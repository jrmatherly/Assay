---
paths:
  - "packages/triggers/**"
  - "packages/jobs-api/**"
  - "packages/db/src/jobs-insert*.ts"
  - "apps/web/lib/jobs-sync*.ts"
  - "apps/web/app/api/jobs/sync/**"
  - "apps/web/lib/cron-*.ts"
  - "apps/web/app/api/cron/**"
  - ".deploy/k8s/sync-*.yaml"
---

# Job sync and scheduled work

Design and decisions (D-numbers in code comments): `docs/specs/01a-full-and-keyword-sync/spec.md`. Operations: `docs/internal/CRON_ENDPOINTS.md`.

## The Ever Jobs client (`packages/jobs-api`)

- It is a client for an external service, a separate repository. It calls `POST /api/jobs/search` (one JSON page, or an NDJSON stream with `format=ndjson`) and `POST /api/jobs/analyze`, with the `x-api-key` header. A change to a request or response shape means checking `packages/jobs-api/src/types.ts`, `packages/jobs-api/src/stream.ts` and `packages/jobs-api/src/ndjson.ts` against that service's DTOs.
- Request fields carry the wire values. ZipRecruiter is `zip_recruiter`, and a request takes one `jobType`, not an array (a job in a response carries an array). Why: the other side answers 400 for anything else. Test: `packages/jobs-api/src/types.test.ts`.
- `EVER_JOBS_API_URL` is the only source of the host. Unset or blank, every call rejects before any request and never trips the circuit breaker. Test: `packages/jobs-api/src/base-url.test.ts`. `apps/web/lib/__tests__/fork-independence.test.ts` fails if upstream's host comes back.
- A paged search retries a 5xx or a 429, three attempts in all, and never a 400 or 404. A stream open is never retried, because a retry is a whole new fan-out, but a failed open still counts against the breaker. Tests: `packages/jobs-api/src/client.test.ts`, `packages/jobs-api/src/stream.test.ts`.
- The stream's end line is parsed additively. An ill-typed count is dropped, and one ill-typed `problemSources` entry drops the whole list, since a list with a hole would make a problem source look clean. A stream without an end line throws `TruncatedStreamError`. Test: `packages/jobs-api/src/stream.test.ts`.
- Long-timeout dispatchers are one undici Agent per timeout bucket, rounded up, never one per exact timeout. Test: `packages/jobs-api/src/dispatcher.test.ts`.

## The sync route (`POST /api/jobs/sync`, `apps/web/lib/jobs-sync-route.ts`)

- Auth is the cron secret (`.claude/rules/api-routes.md`). One run per mode at a time, and a second run of the same mode gets 409.
- The route streams, so a failed run can still be HTTP 200. Every caller reads the summary line and fails on `ok: false` or a missing summary. Tests: `packages/triggers/src/sync-runner.test.ts`, and `apps/web/lib/jobs-sync-cronjob.test.ts` for the two CronJobs under `.deploy/k8s/`.
- Full mode sends no keyword. `searchTerms` with `mode: "full"` is a 400. `siteCategories` from the request wins over `JOBS_SYNC_FULL_SITE_CATEGORIES`, and unknown values in the setting are dropped with a warning. With neither, it sends `DEFAULT_FULL_SITE_CATEGORIES` (every category but `ats`), never an empty or missing list. Why: Ever Jobs is moving to answer 400 to a search that names no source (its spec 10014). Tests: `apps/web/lib/jobs-sync-route.test.ts`, `packages/triggers/src/ingest/config.test.ts`.
- A full run is skipped until this process has seen the service answer in NDJSON (`packages/triggers/src/ingest/upstream-contract.ts`). Test: the contract block in `apps/web/lib/jobs-sync-route.test.ts`.
- A run holding its mode's slot keeps a marker file `hust-jobs-sync-inflight-<mode>` in the temp directory, for a preStop hook to wait on. It removes only a marker carrying its own token, and a marker that cannot be written never fails the sync. Test: `apps/web/lib/jobs-sync-inflight-marker.test.ts`.
- A full run lists the sources with no row seen for `STALE_SOURCE_DAYS` (10) and `judgeStaleSource` (`packages/triggers/src/ingest/run-sync.ts`) gives each a verdict. The reasons in `STALE_WARN_REASONS` warn, and a reason the code does not know alarms. The tasks and the full CronJob fail only on an alarm (a summary from an older app, without verdicts, falls back to the crawl-wide rule). Why: every full crawl is cut somewhere, so the crawl-wide rule kept every run red and hid real failures. Tests: `packages/triggers/src/ingest/run-sync.test.ts`, `packages/triggers/src/sync-runner.test.ts`.
- A setting the sync reads is declared in `turbo.json`. Test: `packages/triggers/src/sync-env.test.ts` (see `.claude/rules/env-startup.md`).

## Writing jobs (`packages/triggers/src/ingest/`)

- Every INSERT into `jobs` runs through `withBoundedJobsInsert` (`packages/db/src/jobs-insert.ts`), each row ends with `createdAt: JOBS_CREATED_AT`, and the conflict set never touches `created_at`. Why: job alerts read a period by `created_at`, and a row that committed after its period was read was never alerted. Tests: `packages/db/src/jobs-insert-guard.test.ts` scans every source file, `packages/db/src/jobs-insert.test.ts`, and the settle-lag cases in `packages/triggers/src/work/job-alerts.test.ts`.
- A shared `dedupKey` makes a job a copy only of another source's posting. One stored copy absorbs at most one posting per source per run. Why: one board copy swallowed every same-title posting of an employer in one city. Test: `packages/triggers/src/ingest/ingestor.test.ts`.
- `mapJobToDb` stores `work_mode` from `deriveWorkMode` (`packages/triggers/src/work-mode.ts`: Ever Jobs' `workFromHomeType`, then `isRemote: true`, then the title and location, then narrow description rules, else `unknown`) and sets `is_remote` to exactly `work_mode = 'remote'`. Why: sources default `isRemote` to false, so `false` never meant on-site. `work_mode` is in `CONTENT_COLUMNS`, so a row stored before the column existed is filled on its next sync. Tests: `packages/triggers/src/work-mode.test.ts`, `map-job.test.ts`, the work-mode case in `job-store.integration.test.ts`.
- Unchanged rows never reach the INSERT, and a stale last-seen marker is refreshed by a narrow UPDATE. Test: `packages/triggers/src/ingest/job-store.integration.test.ts`, on a real Postgres. Opt-in locally with `JOBS_SYNC_IT_DATABASE_URL` naming a pushed database ending in `_it` or `_test`. It truncates `jobs`. CI runs it in the E2E job.
- Each job's search words (`jobSearchTerms`, `jobSkillKeys` from `@ever-hust/utils`) live in the side table `job_search_terms`, never on `jobs`: a GIN index on `jobs` made the last-seen refresh write about 13 times the WAL. The ingestor writes the rows its upsert returned (inserted or changed), after the upsert commits, through `JobStore.writeSearchTerms`. A failure there is reported but never fails or repeats the job write. The table has no foreign key, so cleanup's reference guard ignores it. Cleanup deletes a job's row in the batch transaction that deletes the job, and `POST /api/cron/fill-search-terms` fills jobs without a row and prunes any row whose job is gone. `jobSearchTerms` drops words over `MAX_TERM_LENGTH` (100) characters, since Postgres refuses a GIN entry over 2,712 bytes and fails the whole statement. Tests: the search-terms cases in `packages/triggers/src/ingest/ingestor.test.ts` and `job-store.integration.test.ts`, `packages/triggers/src/work/fill-search-terms.integration.test.ts` (same opt-in), and the side-table cases in `cleanup.test.ts`.
- After each batch that wrote or refreshed rows, the ingestor calls `JobStore.flushSearchTermsPending()` once, and the fill calls `flushSearchTermsPendingFor` once per batch that wrote rows. It runs `gin_clean_pending_list` on `SEARCH_GIN_INDEXES` (the two side-table indexes and `jobs_title_search_idx`). A refresh counts because a non-HOT update inserts into every index. A failure is reported (the fill counts it in `flushFailures`), never retried, and never fails the job write or the fill. Why: each insert adds to a GIN index's pending list, and three syncs' worth made the planner switch the skill lookups to sequential scans (production 2026-12-07: Best for me 0.6 s → 37 s). `fastupdate = off` can't go in the schema, because `drizzle-kit push` then rebuilds both indexes on every push. The app's role owns the indexes, which `gin_clean_pending_list` requires. Tests: the flush cases in `packages/triggers/src/ingest/ingestor.test.ts`, the pending-list cases in `job-store.integration.test.ts` and `fill-search-terms.integration.test.ts`.
- A job-store statement is retried only for a connection-level error (`TRANSIENT_CONNECTION_CODES`), four attempts at most, never for an error the server answered. Test: `packages/triggers/src/ingest/transient-retry.test.ts`.

## Scheduled tasks (`packages/triggers`)

- The sync schedules POST the sync route through `runScheduledSync` (`packages/triggers/src/sync-runner.ts`). The on-demand `sync-jobs` task runs the sync in process with `runInProcessSync`, for runs that can reach the database and Ever Jobs. Every other Trigger task file is a thin caller of `callAppEndpoint` with Bearer `CRON_SECRET`. The database, email and model work lives in `packages/triggers/src/work/` (`@ever-hust/triggers/work`), which never imports the Trigger SDK, and runs in the app behind a route under `apps/web/app/api/cron/`. Why: the Trigger environment has no `DATABASE_URL`, and every task that opened the database there failed. Tests: `packages/triggers/src/tasks.test.ts`, `packages/triggers/src/work/index.test.ts`.
- `callAppEndpoint` throws on any non-2xx and clamps its timeout to 290 s. A cron route answers 500 with the counters in `details` for a partial failure, never 200. Tests: `packages/triggers/src/app-endpoint.test.ts`, `apps/web/lib/__tests__/cron-routes.test.ts`.
- Every sync task runs on the one `sync-jobs` queue with concurrency 1. A keyword tick that starts more than 10 minutes late skips itself, and scheduled runs carry a TTL. Test: `packages/triggers/src/sync-jobs.test.ts`.
- `batch-evaluate` never retries, since each evaluation is a paid model call. Test: `packages/triggers/src/tasks.test.ts`. With payments on it bills each evaluation on the platform model and, with `CREDITS_ENFORCED=true`, answers 402 at zero balance (`.claude/rules/ai-chat.md`, Tool model calls). Its tier gap is in `.claude/rules/api-routes.md`.
- Job alerts send first, then advance `last_sent_at` with a conditional UPDATE to the run's fixed `windowEnd`. The digest goes to the account email, never the address stored on the alert. Test: `packages/triggers/src/work/job-alerts.test.ts`.
- Alert and nudge runs hold an advisory lock, one per alert frequency, and an overlapping run answers 409 and sends nothing. Test: `packages/triggers/src/work/email-run-lock.test.ts`.
- Follow-up nudges stay off unless `FOLLOW_UP_NUDGES_ENABLED` turns them on. Test: `packages/triggers/src/work/follow-up-nudges.test.ts`.
- Cleanup defaults to dry-run (`JOBS_CLEANUP_MODE`). It never deletes a job another table references, and it refuses to run when the live database has a reference the guard does not cover. Test: `packages/triggers/src/work/cleanup.test.ts`.
