/**
 * App-runtime work for the scheduled / background tasks — `@ever-hust/triggers/work`.
 *
 * Everything here touches the database, sends email or calls an LLM, so it runs INSIDE the Next
 * app (behind the CRON_SECRET-guarded `/api/cron/*` routes), never inside a Trigger.dev worker:
 * the Trigger env carries only CRON_SECRET + NEXT_PUBLIC_APP_URL. This entry point must not import
 * `@trigger.dev/sdk` (directly or transitively) so the app can load it without the SDK.
 */
export { CronWorkError, CronInputError, DEFAULT_WORK_BUDGET_MS } from "./errors";

export {
  runCleanup,
  cleanupExpiredJobs,
  resolveCleanupMode,
  CLEANUP_MODES,
  JOB_REFERENCING_COLUMNS,
  DELETE_BATCH_SIZE,
  INBOX_MAIL_RETENTION_DAYS,
  type CleanupMode,
  type CleanupResult,
  type CleanupOptions,
  type JobsCleanupResult,
} from "./cleanup";

export {
  runJobAlerts,
  processAlerts,
  ALERT_FREQUENCIES,
  ALERT_MIN_INTERVAL_MS,
  ALERT_JOBS_SETTLE_MS,
  ALERT_DB_CLOCK_MAX_SKEW_MS,
  JOBS_INSERT_MAX_LATENCY_MS,
  type AlertFrequency,
  type AlertRunResult,
  type JobAlertsRunResult,
} from "./job-alerts";

export {
  alertWindowEndProblem,
  resolveAlertWindowEnd,
  ALERT_WINDOW_END_MAX_FUTURE_MS,
  ALERT_WINDOW_END_MAX_AGE_MS,
} from "./alert-window";

export {
  runFollowUpNudges,
  processFollowUpNudges,
  resolveFollowUpNudgesEnabled,
  NUDGE_COOLDOWN_DAYS,
  type FollowUpNudgeResult,
  type FollowUpNudgeRunResult,
} from "./follow-up-nudges";

export { processFunnelSnapshots, type FunnelSnapshotResult } from "./funnel-snapshots";

export { withEmailRunLock, emailRunLockSql, type EmailRunLockName } from "./email-run-lock";

export {
  runBatchEvaluate,
  type BatchEvaluatePayload,
  type BatchEvaluateResult,
  type InterruptedEvaluation,
} from "./batch-evaluate";

export {
  runBackfillWorkMode,
  BACKFILL_WORK_MODE_BATCH_SIZE,
  type BackfillWorkModeResult,
} from "./backfill-work-mode";

export {
  runBackfillCoordinates,
  BACKFILL_COORDINATES_BATCH_SIZE,
  type BackfillCoordinatesResult,
} from "./backfill-coordinates";

export {
  runFillSearchTerms,
  FILL_SEARCH_TERMS_BATCH_SIZE,
  type FillSearchTermsResult,
  type RewriteSearchTermsResult,
} from "./fill-search-terms";

export {
  runPurgeOutOfCountry,
  classifyStoredJob,
  PURGE_OUT_OF_COUNTRY_BATCH_SIZE,
  ALWAYS_EXCLUDED_SITES,
  type PurgeOutOfCountryResult,
  type PurgeOutOfCountryOptions,
} from "./purge-out-of-country";
