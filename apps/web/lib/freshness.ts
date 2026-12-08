/**
 * Job freshness / liveness signal (spec #4).
 *
 * Hust derives a freshness signal from the `datePosted` / `expiresAt` it already stores, and is
 * forward-compatible with an explicit `liveness` signal from the Ever Jobs API (active/expired/
 * uncertain) when present. Pure + deterministic (`now` is injectable).
 *
 * IMPORTANT (spec #4 invariant): this only *labels* freshness. `uncertain` jobs are surfaced as
 * "Unverified", never hidden — the user decides.
 *
 * `lastSeenAt` is the job's `updated_at`, which the sync refreshes at most weekly on an unchanged
 * row. A job no sync has seen for `UNSEEN_DAYS` is labelled "Not seen recently".
 */
export type FreshnessState = "fresh" | "active" | "stale" | "expired" | "uncertain" | "unseen";

export type LivenessSignal = "active" | "expired" | "uncertain";

export interface Freshness {
  state: FreshnessState;
  ageDays: number | null;
  label: string;
}

/** States that warrant a visible caution badge (the others are "fine, no badge"). */
export const CAUTION_STATES: readonly FreshnessState[] = ["stale", "expired", "uncertain", "unseen"];

/**
 * Days without a sync seeing a job before it is "Not seen recently". Twice the sync's weekly
 * last-seen refresh, and equal to its MERGE_TAKEOVER_DAYS.
 */
export const UNSEEN_DAYS = 14;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const FRESH_MAX_DAYS = 14;
const ACTIVE_MAX_DAYS = 45;

function toDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function computeFreshness(input: {
  datePosted?: string | Date | null;
  expiresAt?: string | Date | null;
  liveness?: LivenessSignal | null;
  /** When a sync last saw the job (`jobs.updated_at`); null skips the check. */
  lastSeenAt: string | Date | null;
  now?: Date;
}): Freshness {
  const now = input.now ?? new Date();
  const posted = toDate(input.datePosted);
  const ageDays =
    posted != null ? Math.floor((now.getTime() - posted.getTime()) / MS_PER_DAY) : null;

  // Precedence: expired > not seen recently > an uncertain liveness signal > the date states.
  const expiresAt = toDate(input.expiresAt);
  if (
    input.liveness === "expired" ||
    (expiresAt != null && expiresAt.getTime() < now.getTime())
  ) {
    return { state: "expired", ageDays, label: "Expired" };
  }

  const lastSeen = toDate(input.lastSeenAt);
  if (lastSeen != null && now.getTime() - lastSeen.getTime() > UNSEEN_DAYS * MS_PER_DAY) {
    return { state: "unseen", ageDays, label: "Not seen recently" };
  }

  if (input.liveness === "uncertain") {
    return { state: "uncertain", ageDays, label: "Unverified" };
  }

  if (posted == null || ageDays == null) {
    return { state: "uncertain", ageDays: null, label: "Date unknown" };
  }
  if (ageDays <= FRESH_MAX_DAYS) return { state: "fresh", ageDays, label: "Fresh" };
  if (ageDays <= ACTIVE_MAX_DAYS) return { state: "active", ageDays, label: "Active" };
  return { state: "stale", ageDays, label: "Stale" };
}

export function isCaution(state: FreshnessState): boolean {
  return CAUTION_STATES.includes(state);
}
