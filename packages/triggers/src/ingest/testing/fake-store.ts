import { locationKey } from "../geocoder";
import {
  LAST_SEEN_REFRESH_DAYS,
  MAX_UPSERT_ROWS_PER_STATEMENT,
  fingerprintKey,
  mergeMayTakeOver,
  type DedupCandidate,
  type DedupCandidateQuery,
  type DedupCandidateRef,
  type ExistingJobRef,
  type JobRow,
  type JobStore,
  type StaleSource,
  type WriteNeed,
  type WrittenRow,
} from "../job-store";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * In-memory {@link JobStore} for unit tests. It mirrors the semantics of the Drizzle store:
 * `upsertBatch` rejects duplicate external ids in one statement (as Postgres does), inserts new
 * rows, rewrites an existing row only when a content column changed / coordinates or the dedup
 * identity get backfilled or its last-seen marker is older than the refresh window, and keeps
 * stored coordinates when the incoming row has none. A merge row (`rawData.id` ≠ `externalId`)
 * only rewrites an owner older than the takeover window. `findWriteNeeds` evaluates the same
 * predicate, split into "write" and "refresh" (a missing row is "write"); `refreshLastSeen` only
 * moves `updatedAt`; `findStaleSources` groups rows by source.
 */

export interface StoredRow extends JobRow {
  id: number;
}

const CONTENT_KEYS: Array<keyof JobRow> = [
  "site",
  "title",
  "companyName",
  "companyUrl",
  "companyLogo",
  "companyIndustry",
  "companyNumEmployees",
  "companyDescription",
  "jobUrl",
  "jobUrlDirect",
  "applyUrl",
  "locationCity",
  "locationState",
  "locationCountry",
  "jobType",
  "department",
  "team",
  "employmentType",
  "jobFunction",
  "salaryMin",
  "salaryMax",
  "salaryCurrency",
  "salaryInterval",
  "datePosted",
];

const hasText = (value: unknown) => typeof value === "string" && /\S/.test(value);

/** Mirrors `descriptionKept()`: the stored text stays (`keep`: complete against incomplete; `blank`: none incoming). */
function descriptionKept(current: StoredRow, row: JobRow) {
  const stored = hasText(current.description);
  return {
    keep: current.descriptionComplete === true && stored && row.descriptionComplete !== true,
    blank: !hasText(row.description) && stored,
  };
}

/** Mirrors `incomingGuarded()`: the effective incoming description, flag, skills, work mode and level. */
function effectiveGuarded(current: StoredRow, row: JobRow) {
  const { keep, blank } = descriptionKept(current, row);
  const text = keep || blank;
  const mode = current.workMode != null && (keep || (blank && row.workMode === "unknown"));
  const emptySkills = Array.isArray(row.skills) && row.skills.length === 0;
  return {
    description: text ? current.description : row.description,
    descriptionComplete: text ? current.descriptionComplete : row.descriptionComplete,
    skills: keep || (blank && emptySkills) ? current.skills : row.skills,
    workMode: mode ? current.workMode : row.workMode,
    isRemote: mode ? current.isRemote : row.isRemote,
    jobLevel: current.jobLevel != null && (keep || (blank && row.jobLevel == null)) ? current.jobLevel : row.jobLevel,
  };
}

/** Mirrors `incomingSignals()`: a missing verdict keeps the stored one; reasons follow the verdict. */
function effectiveSignals(current: StoredRow, row: JobRow) {
  const legitimacy = row.legitimacy ?? current.legitimacy ?? null;
  return {
    liveness: row.liveness ?? current.liveness ?? null,
    legitimacy,
    legitimacyReasons: row.legitimacy != null ? (row.legitimacyReasons ?? null) : (current.legitimacyReasons ?? null),
  };
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const rawField = (row: JobRow, key: string) =>
  (row.rawData as Record<string, unknown> | null | undefined)?.[key];

/** Mirrors the parts of `upsertChangedPredicate()`: "write" (the CASE without the last-seen clause), "refresh", or null. */
function needOf(current: StoredRow, row: JobRow): WriteNeed | null {
  const sourceId = rawField(row, "id");
  const posting = samePosting(current, row);
  if (typeof sourceId === "string" && sourceId !== row.externalId && !posting) {
    // A cross-run merge row: only a stale owner is taken over, and it is never just refreshed.
    return mergeMayTakeOver(current.updatedAt, row.updatedAt) ? "write" : null;
  }
  const signals = effectiveSignals(current, row);
  const guarded = effectiveGuarded(current, row);
  const { keep, blank } = descriptionKept(current, row);
  const changed =
    CONTENT_KEYS.some((k) => !same(current[k], row[k])) ||
    (Object.keys(guarded) as Array<keyof typeof guarded>).some((k) => !same(current[k], guarded[k])) ||
    !same(current.liveness, signals.liveness) ||
    !same(current.legitimacy, signals.legitimacy) ||
    !same(current.legitimacyReasons, signals.legitimacyReasons) ||
    !same(current.expiresAt, row.expiresAt ?? current.expiresAt) ||
    !same(current.postingFingerprint, row.postingFingerprint ?? current.postingFingerprint) ||
    (current.latitude == null && row.latitude != null) ||
    (posting && !same(rawField(current, "id"), sourceId)) ||
    !same(rawField(current, "dedupKey"), rawField(row, "dedupKey")) ||
    (!(keep || blank) && !same(rawField(current, "careerLevel"), rawField(row, "careerLevel")));
  if (changed && !olderCopy(current, row)) return "write";
  return isStale(current.updatedAt, row.updatedAt) ? "refresh" : null;
}

/** Mirrors `samePosting()`: the stored row's posting on the same source, by fingerprint or as its own copy (D36). */
function samePosting(current: StoredRow, row: JobRow): boolean {
  if (row.postingFingerprint == null || current.postingFingerprint == null || row.site !== current.site) return false;
  return row.postingFingerprint === current.postingFingerprint || same(rawField(row, "id"), rawField(current, "id"));
}

/** Mirrors `olderCopy()`: another copy of the stored posting, posted no later than the one stored (D36). */
function olderCopy(current: StoredRow, row: JobRow): boolean {
  const incomingId = rawField(row, "id");
  const storedId = rawField(current, "id");
  if (!samePosting(current, row) || typeof incomingId !== "string" || typeof storedId !== "string") return false;
  if (incomingId === storedId) return false;
  const at = (d: Date | null | undefined) => (d instanceof Date ? d.getTime() : Number.NEGATIVE_INFINITY);
  const incomingAt = at(row.datePosted);
  const storedAt = at(current.datePosted);
  return incomingAt < storedAt || (incomingAt === storedAt && incomingId < storedId);
}

function isStale(storedAt: Date | undefined, seenAt: Date | undefined): boolean {
  return (
    storedAt instanceof Date &&
    seenAt instanceof Date &&
    storedAt.getTime() < seenAt.getTime() - LAST_SEEN_REFRESH_DAYS * DAY_MS
  );
}

/** Mirrors `upsertChangedPredicate()` as a whole (the upsert's WHERE). */
function shouldRewrite(current: StoredRow, row: JobRow): boolean {
  return !olderCopy(current, row) && needOf(current, row) !== null;
}

function existingRefOf(r: StoredRow): ExistingJobRef {
  return {
    externalId: r.externalId,
    hasCoords: r.latitude != null && r.longitude != null,
    locationKey: locationKey({ city: r.locationCity, state: r.locationState, country: r.locationCountry }),
    updatedAt: r.updatedAt instanceof Date ? r.updatedAt : null,
    descriptionComplete: r.descriptionComplete ?? null,
  };
}

export class FakeJobStore implements JobStore {
  readonly rows = new Map<string, StoredRow>();
  readonly calls = {
    findExisting: [] as string[][],
    findByFingerprint: [] as Array<Array<{ site: string; fingerprint: string }>>,
    findDedupCandidates: [] as Array<{ titles: string[]; companies: string[] }>,
    /** The page of every `findDedupCandidates` call, and how many rows it returned. */
    dedupCandidatePages: [] as Array<{ afterId: number; limit: number; rows: number }>,
    findDedupKeys: [] as number[][],
    findWriteNeeds: [] as string[][],
    refreshLastSeen: [] as string[][],
    upsertBatch: [] as JobRow[][],
    writeSearchTerms: [] as number[][],
    flushSearchTermsPending: [] as true[],
    findStaleSources: [] as Array<{ before: Date; limit: number }>,
  };
  /** Make the next N `findWriteNeeds` calls throw. */
  failWriteNeeds = 0;
  /** Make the next N `refreshLastSeen` calls throw. */
  failRefreshes = 0;
  /** Make the next N `upsertBatch` calls with more than one row throw. */
  failBulkUpserts = 0;
  /** External ids whose single-row upsert always throws. */
  readonly poisonIds = new Set<string>();
  /** Make the next N `writeSearchTerms` calls throw. */
  failSearchTerms = 0;
  /** Make the next N `flushSearchTermsPending` calls throw. */
  failFlushes = 0;
  /** Make every call throw (database down). */
  down = false;
  private nextId = 1;

  resetCalls(): void {
    for (const list of Object.values(this.calls)) list.length = 0;
  }

  seed(row: Partial<StoredRow> & Pick<JobRow, "externalId" | "site" | "title">): StoredRow {
    const stored = { rawData: {}, ...row, id: row.id ?? this.nextId++ } as StoredRow;
    this.nextId = Math.max(this.nextId, stored.id + 1);
    this.rows.set(stored.externalId, stored);
    return stored;
  }

  async findExisting(externalIds: string[]): Promise<Map<string, ExistingJobRef>> {
    this.calls.findExisting.push([...externalIds]);
    if (this.down) throw new Error("connection refused");
    const out = new Map<string, ExistingJobRef>();
    for (const id of externalIds) {
      const r = this.rows.get(id);
      if (r) out.set(id, existingRefOf(r));
    }
    return out;
  }

  async findByFingerprint(keys: Array<{ site: string; fingerprint: string }>): Promise<Map<string, ExistingJobRef>> {
    this.calls.findByFingerprint.push(keys.map((k) => ({ ...k })));
    if (this.down) throw new Error("connection refused");
    const out = new Map<string, ExistingJobRef>();
    const wanted = new Set(keys.map((k) => fingerprintKey(k.site, k.fingerprint)));
    const byId = [...this.rows.values()].sort((a, b) => a.id - b.id);
    for (const r of byId) {
      if (!r.postingFingerprint) continue;
      const key = fingerprintKey(r.site, r.postingFingerprint);
      if (wanted.has(key) && !out.has(key)) out.set(key, existingRefOf(r));
    }
    return out;
  }

  async findDedupCandidates(query: DedupCandidateQuery): Promise<DedupCandidateRef[]> {
    this.calls.findDedupCandidates.push({ titles: [...query.titles], companies: [...query.companies] });
    if (this.down) throw new Error("connection refused");
    if (!Number.isInteger(query.limit) || query.limit < 1) throw new RangeError(`bad limit ${query.limit}`);
    const titles = new Set(query.titles);
    const companies = new Set(query.companies);
    const page = [...this.rows.values()]
      .filter(
        (r) =>
          r.id > query.afterId &&
          (titles.has(r.title) || (r.companyName != null && companies.has(r.companyName))),
      )
      .sort((a, b) => a.id - b.id)
      .slice(0, query.limit)
      .map((r) => ({ id: r.id, externalId: r.externalId, title: r.title, companyName: r.companyName ?? null }));
    this.calls.dedupCandidatePages.push({ afterId: query.afterId, limit: query.limit, rows: page.length });
    return page;
  }

  async findDedupKeys(ids: number[]): Promise<DedupCandidate[]> {
    this.calls.findDedupKeys.push([...ids]);
    if (this.down) throw new Error("connection refused");
    const wanted = new Set(ids);
    return [...this.rows.values()]
      .filter((r) => wanted.has(r.id) && typeof rawField(r, "dedupKey") === "string")
      .sort((a, b) => a.id - b.id)
      .map((r) => ({
        id: r.id,
        externalId: r.externalId,
        site: r.site,
        sourceId: typeof rawField(r, "id") === "string" ? (rawField(r, "id") as string) : null,
        dedupKey: rawField(r, "dedupKey") as string,
      }));
  }

  async findWriteNeeds(rows: JobRow[]): Promise<Map<string, WriteNeed>> {
    this.calls.findWriteNeeds.push(rows.map((r) => r.externalId));
    if (this.down) throw new Error("connection refused");
    if (this.failWriteNeeds > 0) {
      this.failWriteNeeds--;
      throw new Error("canceling statement due to statement timeout");
    }
    const out = new Map<string, WriteNeed>();
    for (const row of rows) {
      const current = this.rows.get(row.externalId);
      // A row deleted since the existence lookup is written again (the query's LEFT JOIN).
      const need = current ? needOf(current, row) : "write";
      if (need) out.set(row.externalId, need);
    }
    return out;
  }

  async refreshLastSeen(externalIds: string[], seenAt: Date): Promise<string[]> {
    this.calls.refreshLastSeen.push([...externalIds]);
    if (this.down) throw new Error("connection refused");
    if (this.failRefreshes > 0) {
      this.failRefreshes--;
      throw new Error("canceling statement due to statement timeout");
    }
    const refreshed: string[] = [];
    for (const id of externalIds) {
      const current = this.rows.get(id);
      if (!current || !isStale(current.updatedAt, seenAt)) continue;
      current.updatedAt = seenAt;
      refreshed.push(id);
    }
    return refreshed;
  }

  async findStaleSources(before: Date, limit: number): Promise<StaleSource[]> {
    this.calls.findStaleSources.push({ before, limit });
    if (this.down) throw new Error("connection refused");
    const bySite = new Map<string, { newest: number; rows: number }>();
    for (const r of this.rows.values()) {
      if (!(r.updatedAt instanceof Date)) continue; // NOT NULL in the table
      const site = r.site.trim().toLowerCase();
      const entry = bySite.get(site) ?? { newest: Number.NEGATIVE_INFINITY, rows: 0 };
      entry.newest = Math.max(entry.newest, r.updatedAt.getTime());
      entry.rows++;
      bySite.set(site, entry);
    }
    return [...bySite]
      .filter(([, e]) => e.newest < before.getTime())
      .sort((a, b) => a[1].newest - b[1].newest)
      .slice(0, limit)
      .map(([site, e]) => ({ site, lastSeen: new Date(e.newest).toISOString().replace(/\.\d{3}Z$/, "Z"), rows: e.rows }));
  }

  async upsertBatch(rows: JobRow[]): Promise<WrittenRow[]> {
    this.calls.upsertBatch.push(rows.map((r) => ({ ...r })));
    if (this.down) throw new Error("connection refused");
    if (rows.length > MAX_UPSERT_ROWS_PER_STATEMENT) {
      throw new RangeError(`upsertBatch got ${rows.length} rows; at most ${MAX_UPSERT_ROWS_PER_STATEMENT} fit one bounded jobs INSERT`);
    }
    if (rows.length > 1 && this.failBulkUpserts > 0) {
      this.failBulkUpserts--;
      throw new Error("bulk statement failed");
    }
    const ids = rows.map((r) => r.externalId);
    if (new Set(ids).size !== ids.length) {
      throw new Error("ON CONFLICT DO UPDATE command cannot affect row a second time");
    }
    if (rows.some((r) => this.poisonIds.has(r.externalId))) {
      throw new Error("value rejected by the database");
    }
    const written: WrittenRow[] = [];
    for (const row of rows) {
      const current = this.rows.get(row.externalId);
      if (!current) {
        const id = this.nextId++;
        this.rows.set(row.externalId, { ...row, id });
        written.push({ id, externalId: row.externalId, inserted: true });
        continue;
      }
      if (!shouldRewrite(current, row)) continue;
      this.rows.set(row.externalId, {
        ...current,
        ...row,
        ...effectiveSignals(current, row),
        ...effectiveGuarded(current, row),
        id: current.id,
        latitude: row.latitude ?? current.latitude,
        longitude: row.longitude ?? current.longitude,
        // Mirrors `incomingKept()`: a run without an expiry keeps the stored one.
        expiresAt: row.expiresAt ?? current.expiresAt ?? null,
        postingFingerprint: row.postingFingerprint ?? current.postingFingerprint ?? null,
      });
      written.push({ id: current.id, externalId: row.externalId, inserted: false });
    }
    return written;
  }

  async writeSearchTerms(ids: number[]): Promise<void> {
    this.calls.writeSearchTerms.push([...ids]);
    if (this.down) throw new Error("connection refused");
    if (this.failSearchTerms > 0) {
      this.failSearchTerms--;
      throw new Error("search terms statement failed");
    }
  }

  async flushSearchTermsPending(): Promise<void> {
    this.calls.flushSearchTermsPending.push(true);
    if (this.down) throw new Error("connection refused");
    if (this.failFlushes > 0) {
      this.failFlushes--;
      throw new Error("flush statement failed");
    }
  }
}
