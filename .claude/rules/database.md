---
paths:
  - "packages/db/**"
  - "packages/ai/src/tools/apply-job*.ts"
  - "packages/ai/src/tools/favorite-job*.ts"
  - "packages/ai/src/tools/save-preferences*.ts"
  - "packages/ai/src/tools/learn-preference*.ts"
  - "packages/ai/src/tools/capture-writing-style*.ts"
  - "apps/web/app/api/user/favorites/**"
  - "apps/web/app/api/user/hidden-jobs/**"
  - "apps/web/app/api/user/settings/**"
  - "apps/web/lib/__tests__/*.integration.test.ts"
  - "apps/web/lib/application-pipeline.ts"
  - "packages/ai/src/pipeline/**"
  - "apps/web/app/api/user/applications/**"
---

# Database

- Schemas are in `packages/db/src/schema/`, one file per area, re-exported from `schema/index.ts`. The schema is applied with `db:push`; the SQL files in `packages/db/drizzle/` are stale and nothing runs them.
- The client (`packages/db/src/client.ts`) is a lazy singleton behind a Proxy. It connects on first access only.
- Shared helpers such as `escapeIlike` live in `packages/db/src/helpers.ts`.
- `drizzle-kit push` matches an index by name and never compares its columns or expression (checked 2026-12-08: a changed `jobs_location_search_idx` expression reported "No changes detected"). To change an index's definition, give it a new name in the same change, so push drops the old one and builds the new one.
- The schema is applied with `drizzle-kit push`. A uniqueness rule over more than one column is a `uniqueIndex(...)`, never a table-level `unique(...)`: push reads a constraint's columns back in no fixed order, so it drops and re-adds the constraint on some runs and stops at a prompt when the table has rows. Test: `packages/db/src/schema/unique-constraints.test.ts`. After a schema change, run `pnpm db:push` twice against a throwaway Postgres: the second run must report no changes.
- `ensureJobsColumns` (`packages/db/src/ensure-columns.ts`, run at every pod start) reads the catalog and runs its ALTER and index only when something is missing, under a 2 s `lock_timeout`. Why: even a no-op `ADD COLUMN IF NOT EXISTS` waits for ACCESS EXCLUSIVE on `jobs`, and every read of `jobs` queues behind it until the transaction ahead ends (measured on Postgres 18.7: a reader waited 7.1 s behind an 8 s transaction). Production's migrate hook runs before new pods, so a pod start normally takes no lock on `jobs`. A new `jobs` column added here goes in `JOBS_COLUMNS`. Test: `apps/web/lib/__tests__/ensure-jobs-columns.integration.test.ts` (opt-in `USER_PREFS_IT_DATABASE_URL`).
- A `Date` in raw `sql` goes through `sql.param(value, column)` (as `job-store.ts` does), never a bare `${date}`: postgres.js gets it unmapped and the query fails ("Received an instance of Date"), which made the admin user growth and AI usage routes answer 500. Test: `tests/e2e/authed/admin.authed.spec.ts`.
- Referral rows (`referrals`) have their own rules in `.claude/rules/referrals-organizations.md`.

## `userJobs` rows with status `applied`

The apply tool writes this row with `appliedAt`. The profile's applied list and the inbox job matching read it.

- The favorite and hide toggles never overwrite or delete it. `POST /api/user/favorites` and `POST /api/user/hidden-jobs` answer 409 for it and change nothing. `DELETE /api/user/favorites` deletes only a `favorited` row.
- The chat `favoriteJob` tool (`packages/ai/src/tools/favorite-job.ts`) reads the row with `.for("update")` inside its transaction, as the favorites POST does. For an `applied` row it writes nothing and answers `favorited: false` with the same message as that 409.
- The apply tool writes the row with one upsert on `(user_id, job_id)` (`onConflictDoUpdate` on `user_jobs_unique`) inside the transaction that creates the application. Never a select followed by an update or an insert: an unfavorite that deleted the row after the select left the update with no row (the application committed, no row said `applied`), and a favorite inserted after it made the insert hit the unique key and roll the whole application back.
- Test: `apps/web/lib/__tests__/apply-job-user-jobs.integration.test.ts` races the apply against the favorite toggles on a real Postgres. Opt-in locally: `APPLY_JOB_IT_DATABASE_URL` naming a pushed `*_it` / `*_test` database. CI runs it, with the other two below, in the E2E job.

## Duplicate applications

- The apply tool refuses a second application for a job the user already has one for (any status but `failed`) and answers "You already have an active application for this job.".
- The check leaves `failed` rows out in its `where` (`ne(applications.status, "failed")`), not after `limit(1)`, where an older failed row hid the active one.
- That check is a plain select, which does not block under READ COMMITTED, so the transaction first takes `pg_advisory_xact_lock(hashtext('apply-job:' || userId), jobId)`. Without it, two applies for the same job (one step's parallel tool calls, or two tabs) both passed the check and both created an application.
- `applications_user_job_idx` on `(user_id, job_id)` is deliberately not unique, because existing rows may already be duplicated.
- Test: `apps/web/lib/__tests__/apply-job-duplicate.integration.test.ts` races two applies on a real Postgres (opt-in: the same `APPLY_JOB_IT_DATABASE_URL`).

## Stage suggestions

An email can suggest a stage for an application (`docs/superpowers/plans/completed/2026-12-11-inbox-status-suggestions.md`). The suggestion is two nullable columns on `applications`, `suggested_stage` and `suggested_email_id`.

- Every stage change goes through `setApplicationStage` (`packages/ai/src/pipeline/set-stage.ts`), whose one `UPDATE` sets the stage and clears the suggestion. A new stage writer calls it and never writes `pipelineStage` itself. Why: a suggestion must always match the current stage, and a second statement could leave them apart.
- A suggestion is pending only when `suggestedStage` and `suggestedEmailId` are both set and the application is not `failed`: both screens hide it then, and Approve and Decline answer 409. The foreign key is `ON DELETE SET NULL`, so deleting the email nulls the id, and the disconnect route and the cleanup's inbox-mail rule then null `suggested_stage` on rows whose id went null.
- `suggestStageFromEmail` (`apps/web/lib/application-pipeline.ts`) writes with a compare-and-set on the stage it read, so a manual change between its read and its write leaves no suggestion.
- Approve and Decline (`POST /api/user/applications/[id]/suggestion`) name the stage the user saw and answer 409 when it is not the pending one. No route takes more than one application: there is no "Approve all" (owner decision 2026-12-11).
- Known limit: a decline is not remembered. A later email of the same kind suggests the same stage again, and so does the backfill after a disconnect and reconnect while the application is still at the earlier stage. Fixing it needs a column, left to a later plan.
- Tests: `apps/web/lib/__tests__/stage-suggestion.integration.test.ts` (the same opt-in `APPLY_JOB_IT_DATABASE_URL`), `apps/web/lib/__tests__/stage-suggestion-route.test.ts`, `apps/web/lib/__tests__/stage-suggestion.test.ts`.

## Writes to `users.preferences`

- Every writer (`PATCH /api/user/settings` and the `savePreferences`, `learnPreference` and `captureWritingStyle` tools) reads the row with `.for("update")` inside the transaction that writes the merged JSON back.
- Why: a plain SELECT does not block another writer under READ COMMITTED, and the AI SDK runs one step's tool calls in parallel. Without the lock the later write put back a stale copy, and a just-saved BYOK key, evaluation weights or writing style reverted.
- Test: `apps/web/lib/__tests__/user-preferences-lock.integration.test.ts` races the writers on a real Postgres. Opt-in locally: `USER_PREFS_IT_DATABASE_URL` naming a pushed `*_it` / `*_test` database. CI runs it in the E2E job.
- The `savePreferences` tool checks its input against its own schema only, and the profile page reads the shape of `userPreferencesSchema` (`apps/web/lib/api-schemas.ts`). A preference field the tool takes has the same name, type and enum values there: a text `roleLevel` from the chat made the profile page throw. Test: `apps/web/lib/__tests__/save-preferences-shape.test.ts` (it does not compare length or count limits). `tests/e2e/authed/profile.authed.spec.ts` opens `/profile` for a user whose stored `roleLevel` is text.
- The tool's result leaves `apiKeys` out, as `getUserProfile` does (`.claude/rules/ai-chat.md`). Test: `packages/ai/src/tools/save-preferences.test.ts`.
- Skills a user has live in `users.skills`, skills they want to use in `preferences.targetSkills`; there is no `preferences.skills`. `savePreferences` adds its `profileSkills` to `users.skills` in the same locked transaction (stored items that are not text skipped, HTML stripped, case duplicates dropped, capped at `MAX_PROFILE_SKILLS`); new skills the cap leaves out come back as `profileSkillsNotAdded`, and the tool description tells the model to say so. `ensureUserPreferenceKeys` (`packages/db/src/ensure-columns.ts`, run at boot by `instrumentation.ts`) moves a stored `preferences.skills` into `targetSkills`, so a pod on older code during a rollout can leave one until the next boot. Tests: `save-preferences.test.ts`, and `apps/web/lib/__tests__/user-preference-keys.integration.test.ts` on a real Postgres (the same opt-in `USER_PREFS_IT_DATABASE_URL`).
- `userPreferencesSchema` strips HTML from every free-text preference (`jobTypes`, `roleLevel`, `industries`, `locations`, `targetSkills`, `dealBreakers`, `salaryCurrency`), as the profile PATCH does for skills: the Profile editor shows them. Test: `api-schemas.test.ts`.
- `PATCH /api/user/settings` deletes a preference sent as `null`; the schema allows `null` only for `CLEARABLE_PREFERENCE_KEYS` (`apps/web/lib/api-schemas.ts`). Test: `apps/web/lib/__tests__/user-settings-route.test.ts`.

## Table storage parameters (production only)

- Production sets per-table autovacuum parameters that the schema can't hold. `job_search_terms`: `autovacuum_vacuum_scale_factor = 0.005`, `autovacuum_vacuum_threshold = 150`, `autovacuum_vacuum_insert_scale_factor = 0.01`. `jobs`: `autovacuum_vacuum_scale_factor = 0.01`, `autovacuum_vacuum_threshold = 200`, `autovacuum_vacuum_insert_scale_factor = 0.01`. Analyze and TOAST stay at the defaults. Applied 2026-12-08 (gate G9 of `docs/superpowers/plans/completed/2026-12-07-open-decisions.md`).
- Why: with the defaults `job_search_terms` waited about two days between vacuums, its visibility map went stale, and the no-side-row fallback's index-only scans needed about 20,000 heap fetches. These values vacuum it about every two hours.
- Drizzle can't declare table storage parameters, and `drizzle-kit push` doesn't read them back, so deploys and the migrate job leave them in place (checked on Postgres 18.7). A rebuilt or restored database needs them set again by hand. Don't set them at boot (`ensureJobsColumns`): the lock would block a running vacuum on every pod start.
- Check: `select relname, reloptions from pg_class where relname in ('jobs','job_search_terms')`. Undo: `ALTER TABLE … RESET (…)`.
