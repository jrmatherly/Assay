import { sql } from "drizzle-orm";
import { db as defaultDb, jobSearchTerms, jobs, type Database } from "@ever-hust/db";
import { parseJobPost, type JobPostDto } from "@ever-hust/jobs-api";
import { decodeHtmlEntities } from "@ever-hust/utils";
import { parseCountries } from "../ingest/config";
import { jobCountries, outsideCountries } from "../ingest/country-filter";
import { countryCodeOf } from "../ingest/gazetteer";
import { flushSearchTermsPendingFor } from "../ingest/job-store";
import { JOB_REFERENCES, assertReferencesCovered, jobReferenceGuard } from "./cleanup";
import { CronInputError, CronWorkError, deadlineFrom } from "./errors";

export const PURGE_OUT_OF_COUNTRY_BATCH_SIZE = 1_000;
/** Sample rows kept per site and kind. */
export const PURGE_SAMPLES_PER_SITE = 5;
/**
 * Sites always kept, whatever `excludeSites` says. Before Trommel 0.9.0 Himalayas sent only the
 * first country a job was open to, so a job open to Canada and the US was stored as Canada only,
 * with no trace of the US.
 */
export const ALWAYS_EXCLUDED_SITES: readonly string[] = ["himalayas"];

export type PurgeOutOfCountryMode = "dry-run" | "delete";

/** How the purge reads one stored `raw_data`. */
export type StoredJobClass =
  | { kind: "unparsable" }
  | { kind: "no-country" }
  | { kind: "allowed" }
  | { kind: "us-mention"; countries: string[] }
  | { kind: "outside"; countries: string[] };

/** A US form as a whole word: US, USA, U.S., U.S.A., United States (of America), any case. */
const US_MENTION = /(?<![\p{L}\p{N}])(?:u\.s\.a\.?|u\.s\.?|usa|us|united states(?: of america)?)(?![\p{L}\p{N}])/iu;

/**
 * The location objects of a job: the parsed ones, plus the raw `locations[]` elements. One
 * malformed element makes {@link parseJobPost} drop the whole array, and rows stored before the
 * schema declared `locations` kept it unvalidated, so the raw array is read as well, with a
 * plain-text `location` as one more label.
 */
function locationObjects(job: JobPostDto, raw: unknown): Record<string, unknown>[] {
  const rawJob = raw as { location?: unknown; locations?: unknown } | null;
  const extra: unknown[] = Array.isArray(rawJob?.locations) ? [...rawJob.locations] : [];
  // A plain-text location is dropped by parseJobPost; keep its text as a label.
  if (typeof rawJob?.location === "string") extra.push({ text: rawJob.location });
  return [job.location, ...(job.locations ?? []), ...extra].filter(
    (loc): loc is Record<string, unknown> => typeof loc === "object" && loc !== null,
  );
}

/** The location labels a job carries: `name`, `text`, `city` and `state` of every location. */
function locationLabels(locations: Record<string, unknown>[]): string[] {
  const out: string[] = [];
  for (const fields of locations) {
    for (const key of ["name", "text", "city", "state"]) {
      const value = fields[key];
      if (typeof value === "string" && value) out.push(decodeHtmlEntities(value));
    }
  }
  return out;
}

/**
 * Classifies a stored job by the sync's country filter ({@link outsideCountries}): `outside` is
 * a delete candidate; anything else is kept. Raw data that does not parse as a job, or names no
 * recognised country, is kept. With the US allowed, an outside job whose location labels name the
 * US is `us-mention` and kept: before Trommel 0.9.0 the shared location parser kept only the first
 * of several countries ("Canada or US" stored as Canada).
 */
export function classifyStoredJob(raw: unknown, allowed: ReadonlySet<string>): StoredJobClass {
  const parsed = parseJobPost(raw);
  if (!parsed.ok) return { kind: "unparsable" };
  const countries = jobCountries(parsed.job);
  if (countries.size === 0) return { kind: "no-country" };
  if (!outsideCountries(parsed.job, allowed)) return { kind: "allowed" };
  const locations = locationObjects(parsed.job, raw);
  const rawCountry = (loc: Record<string, unknown>) =>
    typeof loc.country === "string" ? countryCodeOf(decodeHtmlEntities(loc.country)) : null;
  if (locations.some((loc) => allowed.has(rawCountry(loc) ?? ""))) return { kind: "allowed" };
  const found = [...countries].sort();
  if (allowed.has("US") && locationLabels(locations).some((label) => US_MENTION.test(label))) {
    return { kind: "us-mention", countries: found };
  }
  return { kind: "outside", countries: found };
}

export interface PurgeSample {
  id: number;
  location?: unknown;
  locations?: unknown;
  countryCode?: string;
  countries: string[];
}

export interface PurgeCounts {
  /** Out-of-country, unreferenced, not excluded: deleted in `delete` mode. */
  wouldDelete: number;
  /** Rows deleted (`delete` mode). */
  deleted: number;
  /** `wouldDelete` rows the delete left: referenced or changed since the read. */
  skipped: number;
  /** Out-of-country rows something references. */
  keptReferenced: number;
  /** Rows whose job names no recognised country. */
  keptNoCountry: number;
  /** Rows whose `raw_data` does not parse as a job. */
  keptUnparsable: number;
  /** Out-of-country rows whose location labels name the US (see {@link classifyStoredJob}). */
  keptUsMention: number;
  /** Out-of-country rows of an excluded site (`excludeSites` or {@link ALWAYS_EXCLUDED_SITES}). */
  excluded: number;
  /** Rows with an allowed country. */
  allowed: number;
}

export interface PurgeSiteResult extends PurgeCounts {
  /** Up to {@link PURGE_SAMPLES_PER_SITE} `wouldDelete` rows. */
  samples: PurgeSample[];
  /** Up to {@link PURGE_SAMPLES_PER_SITE} `keptUsMention` rows. */
  usMentionSamples: PurgeSample[];
}

export interface PurgeOutOfCountryResult {
  mode: PurgeOutOfCountryMode;
  countries: string[];
  excludeSites: string[];
  /** Rows read by this call. */
  scanned: number;
  totals: PurgeCounts;
  /** Per `jobs.site`, only sites with a row read. */
  sites: Record<string, PurgeSiteResult>;
  /** Batches whose GIN pending-list flush failed; their deletes stay. */
  flushFailures: number;
  /** The last job id read; send it back as `cursor` to continue. */
  cursor: number;
  /** True once the walk reached the last job. */
  done: boolean;
}

export interface PurgeOutOfCountryOptions {
  mode?: PurgeOutOfCountryMode;
  /** Allowed ISO2 codes. Absent: `JOBS_SYNC_COUNTRIES`. Must end up non-empty. */
  countries?: readonly string[];
  excludeSites?: readonly string[];
  cursor?: number;
  batchSize?: number;
  budgetMs?: number;
  database?: Database;
  env?: Record<string, string | undefined>;
}

const emptyCounts = (): PurgeCounts => ({
  wouldDelete: 0,
  deleted: 0,
  skipped: 0,
  keptReferenced: 0,
  keptNoCountry: 0,
  keptUnparsable: 0,
  keptUsMention: 0,
  excluded: 0,
  allowed: 0,
});

/** The allowed list, parsed like `JOBS_SYNC_COUNTRIES`; an empty list or an unknown code is a 400. */
function resolveCountries(opts: PurgeOutOfCountryOptions): string[] {
  const raw = opts.countries ? opts.countries.join(",") : (opts.env ?? process.env).JOBS_SYNC_COUNTRIES;
  const { countries, rejected } = parseCountries(raw);
  if (rejected.length > 0) throw new CronInputError(`Unknown country codes: ${rejected.join(", ")}`);
  if (countries.length === 0) {
    throw new CronInputError("No allowed countries: send `countries` or set JOBS_SYNC_COUNTRIES");
  }
  return countries;
}

function sampleOf(id: number, raw: unknown, countries: string[]): PurgeSample {
  const job = raw as Partial<JobPostDto>;
  const sample: PurgeSample = { id, countries };
  if (job.location !== undefined) sample.location = job.location;
  // The first few only: about 1,960 sources × 10 samples each would otherwise make a large response.
  if (job.locations !== undefined) sample.locations = Array.isArray(job.locations) ? job.locations.slice(0, 3) : job.locations;
  if (job.countryCode !== undefined) sample.countryCode = job.countryCode;
  return sample;
}

function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  const rows = (result as { rows?: unknown } | null)?.rows;
  return Array.isArray(rows) ? (rows as T[]) : [];
}

interface Candidate {
  id: number;
  site: string;
  hash: string | null;
}

/**
 * Deletes stored jobs whose known countries are all outside the allowed list (R23, gate G14 of
 * `docs/superpowers/plans/completed/2026-12-07-open-decisions.md`), behind `POST /api/cron/purge-out-of-country`.
 * Each row's `raw_data` is read as the Ever Jobs job and classified by the sync's own filter
 * ({@link classifyStoredJob}). Kept: rows that do not parse, name no recognised country, name an
 * allowed one, have a US location label, belong to an excluded site, or that the cleanup's
 * reference guard covers. `dry-run` (the default) only counts. `delete` deletes per batch in one
 * transaction: the jobs whose reference guard still holds and whose `raw_data` is unchanged since
 * the read, then their `job_search_terms` rows, then flushes the search indexes' pending lists.
 * Walks `jobs.id > cursor` until its budget; send back `cursor` until `done`. Running it again
 * after a full delete deletes nothing.
 */
export async function runPurgeOutOfCountry(opts: PurgeOutOfCountryOptions = {}): Promise<PurgeOutOfCountryResult> {
  const countries = resolveCountries(opts);
  const allowed = new Set(countries);
  const mode = opts.mode ?? "dry-run";
  // Compared ignoring case and spaces, as the job store compares sites.
  const siteKey = (site: string) => site.trim().toLowerCase();
  const excludeSites = [...new Set([...(opts.excludeSites ?? []), ...ALWAYS_EXCLUDED_SITES].map(siteKey))].sort();
  const excluded = new Set(excludeSites);
  const { batchSize = PURGE_OUT_OF_COUNTRY_BATCH_SIZE, budgetMs, database = defaultDb } = opts;
  const deadline = deadlineFrom(Date.now(), budgetMs);

  const result: PurgeOutOfCountryResult = {
    mode,
    countries,
    excludeSites,
    scanned: 0,
    totals: emptyCounts(),
    sites: {},
    flushFailures: 0,
    cursor: opts.cursor ?? 0,
    done: false,
  };
  const count = (site: string, key: keyof PurgeCounts, n = 1) => {
    if (n === 0) return;
    result.totals[key] += n;
    result.sites[site]![key] += n;
  };

  await assertReferencesCovered(database, JOB_REFERENCES);
  const guard = jobReferenceGuard();

  try {
    for (;;) {
      // The two description fields are optional in the job schema and never read here.
      const rows = rowsOf<{ id: number; site: string; raw: unknown; hash: string | null }>(
        await database.execute(sql`
          SELECT ${jobs.id} AS id, ${jobs.site} AS site,
            CASE WHEN jsonb_typeof(${jobs.rawData}) = 'object'
              THEN ${jobs.rawData} - 'description' - 'companyDescription' ELSE ${jobs.rawData} END AS raw,
            md5(${jobs.rawData}::text) AS hash
          FROM ${jobs} WHERE ${jobs.id} > ${result.cursor}
          ORDER BY ${jobs.id} LIMIT ${batchSize}`),
      );
      if (rows.length === 0) {
        result.done = true;
        return result;
      }

      const candidates: Candidate[] = [];
      const samples = new Map<number, PurgeSample>();
      for (const row of rows) {
        const id = Number(row.id);
        const site = row.site;
        const entry = (result.sites[site] ??= { ...emptyCounts(), samples: [], usMentionSamples: [] });
        const found = classifyStoredJob(row.raw, allowed);
        if (found.kind === "unparsable") count(site, "keptUnparsable");
        else if (found.kind === "no-country") count(site, "keptNoCountry");
        else if (found.kind === "allowed") count(site, "allowed");
        else if (excluded.has(siteKey(site))) count(site, "excluded");
        else if (found.kind === "us-mention") {
          count(site, "keptUsMention");
          if (entry.usMentionSamples.length < PURGE_SAMPLES_PER_SITE) {
            entry.usMentionSamples.push(sampleOf(id, row.raw, found.countries));
          }
        } else {
          candidates.push({ id, site, hash: row.hash });
          samples.set(id, sampleOf(id, row.raw, found.countries));
        }
      }

      if (candidates.length > 0) {
        const idList = sql.join(
          candidates.map((c) => sql`${c.id}`),
          sql`, `,
        );
        const referenced = new Set(
          rowsOf<{ id: number }>(
            await database.execute(sql`SELECT ${jobs.id} AS id FROM ${jobs} WHERE ${jobs.id} IN (${idList}) AND NOT (${guard})`),
          ).map((r) => Number(r.id)),
        );
        const deletable = candidates.filter((c) => {
          if (!referenced.has(c.id)) return true;
          count(c.site, "keptReferenced");
          return false;
        });
        for (const c of deletable) {
          count(c.site, "wouldDelete");
          const entry = result.sites[c.site]!;
          if (entry.samples.length < PURGE_SAMPLES_PER_SITE) entry.samples.push(samples.get(c.id)!);
        }

        if (mode === "delete" && deletable.length > 0) {
          const gone = await deleteBatch(database, deletable, guard);
          for (const c of deletable) {
            if (gone.has(c.id)) count(c.site, "deleted");
            else count(c.site, "skipped");
          }
          if (gone.size > 0) {
            try {
              await flushSearchTermsPendingFor(database);
            } catch (err) {
              result.flushFailures++;
              console.error("[purge-out-of-country] flushing the search indexes' pending lists failed:", err);
            }
          }
        }
      }

      result.scanned += rows.length;
      result.cursor = Number(rows[rows.length - 1]!.id);
      if (rows.length < batchSize) {
        result.done = true;
        return result;
      }
      if (Date.now() >= deadline) return result;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[purge-out-of-country] failed:", msg);
    throw new CronWorkError(`Out-of-country purge failed: ${msg}`, result);
  }
}

/**
 * One transaction: deletes the jobs the reference guard still allows and whose `raw_data` is
 * unchanged since the read, then their search-term rows. Returns the deleted ids.
 */
async function deleteBatch(database: Database, deletable: Candidate[], guard: ReturnType<typeof jobReferenceGuard>) {
  return database.transaction(async (tx) => {
    const values = sql.join(
      deletable.map((c) => sql`(${c.id}::integer, ${c.hash}::text)`),
      sql`, `,
    );
    const gone = rowsOf<{ id: number }>(
      await tx.execute(sql`
        DELETE FROM ${jobs} USING (VALUES ${values}) AS v(id, hash)
        WHERE ${jobs.id} = v.id AND md5(${jobs.rawData}::text) IS NOT DISTINCT FROM v.hash AND ${guard}
        RETURNING ${jobs.id} AS id`),
    ).map((r) => Number(r.id));
    if (gone.length > 0) {
      await tx.execute(sql`DELETE FROM ${jobSearchTerms} WHERE ${jobSearchTerms.id} IN (${sql.join(
        gone.map((id) => sql`${id}`),
        sql`, `,
      )})`);
    }
    return new Set(gone);
  });
}
