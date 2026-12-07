/** Where a job is done. `unknown` means the posting does not say, which is most of them. */
export const WORK_MODES = ["remote", "hybrid", "onsite", "unknown"] as const;
export type WorkMode = (typeof WORK_MODES)[number];

export const WORK_MODE_LABELS: Record<WorkMode, string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  onsite: "On-site",
  unknown: "Not stated",
};

const isWorkMode = (v: unknown): v is WorkMode => (WORK_MODES as readonly unknown[]).includes(v);

/**
 * A job row's work mode. `jobs.work_mode` is null only on rows the backfill has not reached yet:
 * those read `is_remote`, whose false proves nothing, so they are never on-site.
 */
export function workModeOf(row: { workMode?: string | null; isRemote?: boolean | null }): WorkMode {
  if (isWorkMode(row.workMode)) return row.workMode;
  return row.isRemote === true ? "remote" : "unknown";
}
