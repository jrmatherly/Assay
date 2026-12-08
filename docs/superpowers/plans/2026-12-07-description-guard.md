# Description Guard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Owner-approved 2026-12-07 evening with decisions 1–4 as recommended. Tasks 1–3 built (release and post-deploy steps pending). Drafted for the owner's review, 2026-12-07. Reviewed the same day (Opus 5.5, high) and revised: a blank description is never written, work mode, skills and job level follow the signals that don't depend on the description, and a rollback section was added. Revised again after Trommel's second follow-up: `job_level` is guarded, the raw `careerLevel` comparison is skipped while the text is kept, and merge takeovers are guarded too (decision 4). Every commit, push and tag needs the owner's yes.

**Goal:** Keep a job's full description, and the skills, work mode and job level stored with it, when a later sync sends a snippet or nothing.
- Trommel asked for this: its plan 8, Phase H item 1, decision D4, owner-approved as Q-155.
- It must be deployed before Trommel 0.7.0. That release fetches full descriptions for a few jobs per scrape (Dice, Wellfound, SimplifyJobs, JobsByLevel) and sends the board's snippet or null for the rest.
- The same rule stops today's flip, where jobsbylevel rows alternate between a description and none.

**Architecture:**
- Trommel adds `descriptionComplete?: boolean | null` to `JobPostDto` (its Spec 10015, additive). Assay stores it in a new nullable column, `jobs.description_complete`.
- The upsert computes effective values for `description`, `description_complete`, `skills`, `work_mode`, `is_remote` and `job_level` from the stored row and the incoming one.
- It writes those values in `upsertSet` and compares them in `contentChanged`, the way the signal columns already work (`incomingSignals`, `packages/triggers/src/ingest/job-store.ts`).
- A cross-run merge takeover (`isMergeRow`) goes through the same guard (decision 4). It is the same posting from another source, and it happens only once the stored row is stale.
- The ingestor's read-ahead (`buildWriteNeedsQuery`) evaluates the same predicate, so a kept row counts as unchanged, not updated.

**Tech Stack:**
- Drizzle SQL in `packages/triggers/src/ingest/job-store.ts`.
- `packages/triggers/src/map-job.ts`, `packages/jobs-api/src/types.ts`, `packages/db/src/schema/jobs.ts`, `packages/db/src/ensure-columns.ts`.
- Postgres 18. Jest unit tests and the opt-in job-store integration test.

## Evidence (from Trommel's findings, measured read-only on Assay production, 2026-12-07)

- `mapJobToDb` turns an absent description into `null` (`map-job.ts:39`). `contentChanged` counts any difference, and `upsertSet` writes the incoming value unguarded.
- jobsbylevel already flips. In 2.6 days, 2,190 of the 4,155 rows without a description and 129 of the 137 with one were rewritten.
- `skills: dto.skills ?? []` (`map-job.ts:40`) is a content column. SimplifyJobs and JobsByLevel send detail-page skills only for jobs whose detail was fetched that run.
- `work_mode` and `is_remote` are derived partly from the incoming description (`map-job.ts:11-17`). `deriveWorkMode` checks `workFromHomeType`, `isRemote: true`, title and location, and only then the description (`work-mode.ts`, `RULES`).
- `job_level` comes from Trommel's career-level classifier, which reads the first 3,000 visible characters of the description (`career-level.rules.ts:21` in Trommel). Assay stores it through `resolveJobLevel` (`map-job.ts:46,67`), so a snippet, the full text and null can each give a different level.
- `contentChanged` also compares `raw_data -> 'careerLevel'` directly (`job-store.ts:328`), and `raw_data` is replaced wholesale. With `job_level` kept, a kept row would still count as changed whenever the snippet classifies differently.
- Nothing reads `raw_data`'s description. The keys read are `id`, `dedupKey`, `careerLevel` and `workFromHomeType`. So a kept text beside a snippet in `raw_data` is harmless.
- Trommel's documents (uncommitted in its tree): `trommel/docs/plans/2026-12-07-description-skills-findings.md` (F18, F19) and `trommel/docs/plans/2026-12-07-plan-8-descriptions-and-skills.md` (D4, Phase H, Global constraints).

## The rule

`S` is the stored row and `I` the incoming one. A description is *blank* when it is null or holds no non-whitespace character. The rule applies to every conflicting row, merge takeovers included (decision 4).

0. A blank incoming description never replaces a non-blank stored one, whatever its flag. The stored description and flag stay.
1. `I.descriptionComplete = true` with a non-blank description: write I's description, skills and work mode, and store the flag `true`.
2. Otherwise, when `S.description_complete = true` and S's description is non-blank, keep S's description, flag, skills, `work_mode`, `is_remote` and `job_level`.
3. Otherwise a non-blank incoming description is written with I's flag (`false` or null), skills and work mode.
4. When rule 0 keeps the stored text and I's flag is not true:
   - **Skills:** I's skills are taken unless they are empty (`[]`), in which case S's stay. A board that sends tags without a description still updates them.
   - **Work mode:** S's `work_mode` and `is_remote` stay only when I's derived mode is `unknown` and S's is not null. A mode from `workFromHomeType`, `isRemote` or the title still wins, and a row whose `work_mode` is null still gets it filled (`.claude/rules/jobs-sync.md`).
   - **Job level:** S's `job_level` stays only when I's is null and S's is not. A level the incoming posting resolves (`careerLevel`, else `dto.jobLevel`) still wins; Ever Jobs' classifier reads the title first, so a missing description rarely changes it.
   - A kept work mode ignores a newer structured label (Dice `workplaceTypes`, BuiltIn) until a complete description arrives. Trommel accepts this.
5. The values kept, not the incoming ones, go into `contentChanged`, so a kept row counts as unchanged. The `raw_data -> 'careerLevel'` comparison is skipped while the text is kept (`keep` or `blank`): the kept `job_level` already stands for it, and a level the board states is compared through the column.
6. `mapJobToDb` maps a blank description to null, and stores `descriptionComplete` as null whenever the description is blank (Trommel: the flag is "unset when the description is null").
7. The flag lives in `jobs.description_complete` (`boolean`, null), because `upsertSet` replaces `raw_data`. `JobPostSchema` gains `descriptionComplete` as a nullable optional boolean with `.catch(undefined)`.

`work_mode` and `is_remote` always use the same condition, so `is_remote` stays exactly `work_mode = 'remote'`.

## Global Constraints

- Every INSERT into `jobs` still runs through `withBoundedJobsInsert` (`.claude/rules/jobs-sync.md`). The guard lives in the upsert's `SET` and `WHERE` only.
- The merge path keeps its own `WHERE` (`takesOverOwner`), but its `SET` is the same guarded `upsertSet`. So a takeover by a snippet keeps the stored full text, while `raw_data`, `site` and the URLs switch to the new source (decision 4).
- `FakeJobStore` (`ingest/testing/fake-store.ts`) mirrors the upsert predicate and gets the same rule. Its `CONTENT_KEYS` lacks `workMode` today, a gap in the base that this plan closes.
- The column is nullable. `drizzle-kit push` adds it instantly on Postgres, since it has no default, and `ensureJobsColumns` adds it at boot, as was done for `work_mode`. Push twice; the second run reports no changes.
- `job_search_terms` follows the stored row: `writeSearchTermsFor` reads `jobs` after the upsert commits, so it sees the kept description and skills.

## Task 1: The contract field and the column

**Files:** `packages/jobs-api/src/types.ts`, `packages/jobs-api/src/types.test.ts`, `packages/db/src/schema/jobs.ts`, `packages/db/src/ensure-columns.ts`, `packages/triggers/src/map-job.ts`, `packages/triggers/src/map-job.test.ts`.

- [x] Failing tests:
  - `JobPostSchema` keeps `descriptionComplete: true`, `false` and `null`, and drops `"yes"` to undefined without failing the job.
  - `mapJobToDb` maps the flag through. It maps `"  \n"` and a missing description to null, with the flag null even when the DTO said `true` for a blank description.
- [x] Implement:
  - `descriptionComplete: z.boolean().nullable().optional().catch(undefined)` and the field on the `JobPostDto` type.
  - `descriptionComplete: boolean("description_complete")` on `jobs`.
  - `ADD COLUMN IF NOT EXISTS description_complete boolean` in `ensureJobsColumns`.
  - In `mapJobToDb`: the blank-to-null description and its flag rule. `deriveWorkMode` gets the cleaned description.
- [x] `pnpm db:push` twice on a throwaway database; the second run reports no changes.

## Task 2: The guard in the upsert and the change check

**Files:**
- `packages/triggers/src/ingest/job-store.ts`: `CONTENT_COLUMNS`, the new `GUARDED_COLUMNS` and `incomingGuarded`, `contentChanged` (with the `careerLevel` comparison), `upsertSet`, `COMPARED_COLUMNS`.
- `ingest/testing/fake-store.ts`.
- Tests: `job-store.test.ts` (`EXPECTED_CONTENT_COLUMNS` and the `COMPARED_COLUMNS` length check), `job-store.integration.test.ts`, `ingestor.test.ts`.

- [x] Failing integration tests (real Postgres, `JOBS_SYNC_IT_DATABASE_URL`). Each syncs one posting several times.
  - **Fails before the change:**
    - A complete text (`true`) survives a later snippet (`false`) and a later null. Its skills, `work_mode`, `is_remote` and `job_level` survive with it, even when the snippet derives another mode and its `careerLevel` differs.
    - The first snippet sync after the complete text, with a different `careerLevel` in the DTO, reports `unchanged: 1` and leaves the row's `xmin` as it was.
    - Under rule 0, an incoming `jobLevel` the board states replaces the stored level, and a null one keeps it.
    - With no flags at all, a null description never replaces stored text.
    - Under rule 0, incoming `skills: []` keeps the stored skills, and a non-empty incoming list replaces them.
    - Under rule 0, `workFromHomeType: "Remote"` writes `remote`, and a stored null `work_mode` gets filled.
    - A merge takeover by a snippet (another source's posting with the same `dedupKey`, owner stale for the takeover window) keeps the owner's complete text and flag, and writes the new source's `raw_data` and `site`. A takeover with a complete text replaces it.
  - **Regression guards (pass before the change too):**
    - A later complete text replaces a complete text.
    - With no flags, a new non-blank text replaces the old one.
    - The search-terms row of a kept job holds the full text's words.
- [x] Failing unit tests:
  - The `FakeJobStore` cases in `ingestor.test.ts` mirror rules 0 to 5 and the merge exclusion.
  - The SQL-shape tests pin the new `CONTENT_COLUMNS`, `GUARDED_COLUMNS` and `COMPARED_COLUMNS`.
- [x] Implement:
  - Move `description`, `skills`, `work_mode`, `is_remote` and `job_level` out of `CONTENT_COLUMNS` into `GUARDED_COLUMNS`, together with `description_complete`.
  - `incomingGuarded(alias)` computes, for `S` = `jobs` and `I` = the alias:
    - `stored = S.description ~ '\S'`, `incomingBlank = I.description IS NULL OR I.description !~ '\S'`
    - `keep = S.description_complete IS TRUE AND stored AND I.description_complete IS NOT TRUE`
    - `blank = incomingBlank AND stored`
    - `description`, `description_complete`: `CASE WHEN keep OR blank THEN S.x ELSE I.x END`
    - `skills`: `CASE WHEN keep OR (blank AND I.skills = '[]'::jsonb) THEN S.skills ELSE I.skills END`
    - `work_mode`, `is_remote`: `CASE WHEN S.work_mode IS NOT NULL AND (keep OR (blank AND I.work_mode = 'unknown')) THEN S.x ELSE I.x END`
    - `job_level`: `CASE WHEN S.job_level IS NOT NULL AND (keep OR (blank AND I.job_level IS NULL)) THEN S.job_level ELSE I.job_level END`
  - In `contentChanged`, the `raw_data -> 'careerLevel'` comparison becomes `NOT (keep OR blank) AND (S.raw_data -> 'careerLevel') IS DISTINCT FROM (I.raw_data -> 'careerLevel')`.
  - `contentChanged` compares `(guarded columns) IS DISTINCT FROM (incomingGuarded(alias))`. `upsertSet` writes `incomingGuarded("excluded")`. `COMPARED_COLUMNS` lists the guarded columns, so `buildWriteNeedsQuery` sends `description_complete` too.
  - `FakeJobStore` gets the same function in TypeScript, with `workMode`, `jobLevel` and `descriptionComplete` among its keys, and the same `careerLevel` rule.
- [x] Run the unit and integration tests, `pnpm check-types` and `pnpm lint`.

## Built (2026-12-07 evening)

- Tests watched failing first: 2 contract and mapping tests, 6 of 7 integration cases (the regression guard passed before, as planned), 8 unit cases. Suite after: 4,944 passed with the opt-in database suites on; type-check and lint clean. `drizzle-kit push` twice on a throwaway database: the second run reported no changes.
- Rulings: the `keep` and `blank` predicates never evaluate to null (`coalesce(description ~ '\S', false)`), so the gated `careerLevel` clause can't turn the change test null. The tests state `workFromHomeType: "Remote"` for the complete posting, because "fully remote" in prose isn't one of `deriveWorkMode`'s narrow rules.
- The guard covers merge takeovers (decision 4), so the "merge exclusion" this plan's first draft listed among the `FakeJobStore` cases is a merge-guard case instead.

## Task 3: Records and release

- [x] `.claude/rules/jobs-sync.md`:
  - Rewrite the line saying "`work_mode` is in `CONTENT_COLUMNS`". It is now a guarded column, still filled on a row's next sync.
  - Add one entry for the rule, why it exists, and its tests.
- [x] `docs/upstream-review/deviations.md`: amend the work-mode row, which names `CONTENT_COLUMNS`, and add one row for the guard (`map-job.ts`, `job-store.ts`, `types.ts`).
- [x] Release notes (written; they go in the tag message):
  - **Schema:** the push adds a nullable column. There is no rewrite and no lock beyond an instant `ALTER`.
  - **Blank descriptions:** a stored description is never replaced by a blank one again.
  - **Unflagged rows:** existing rows have a null flag. Until a complete (`true`) text arrives, a non-blank snippet marked `false` still replaces a stored full text whose flag is null.
- [ ] After the deploy:
  - Tell the Trommel session the Assay version, so its Phase A and 0.7.0 can go ahead.
  - After a day, ask the home-cluster session for a read-only check: how many jobsbylevel rows the keyword syncs rewrote, against 2,319 in 2.6 days before.

## Rollback

- Roll back past this release only while Trommel is below 0.7.0.
- Skip the old release's migrate job. Its `drizzle-kit push` would propose dropping `description_complete`, wait for confirmation and fail after 300 s (`.deploy/web/Dockerfile`).
- The old code ignores the column but keeps writing snippets and nulls under a stale `true` flag. Under the precondition above no source has sent `true`, so nothing needs resetting. If Ever Jobs already sent the flag, reset only rows whose stored text came from a snippet or null under the old code: `UPDATE jobs SET description_complete = NULL WHERE description_complete AND updated_at >= <rollback start> AND (raw_data -> 'descriptionComplete') IS DISTINCT FROM 'true'::jsonb`, a production write through the home-cluster session with the owner's yes. Rows the old code only refreshed keep their full text and flag.

- If Ever Jobs is rolled back to a version that no longer sends the flag, every row stored with `true` keeps its text, skills, mode and level on each later sync, and newer full texts are dropped, until a `true` arrives again. Release them with `UPDATE jobs SET description_complete = NULL WHERE description_complete`, a production write through the home-cluster session with the owner's yes.
## Later

- A complete text from another source can't take over an owner that holds a snippet or null until the takeover window (14 days) passes, and within one batch the first copy seen wins. A rule that lets a complete text take over an incomplete owner would close that gap (second final review, 2026-12-07).
- Trommel's spec 10015 says a level "the board states (`jobLevel`)" wins under a blank description; Assay lets any resolved level win, including one Ever Jobs' classifier takes from the title. Align the wording on the Trommel side.

## Decisions for the owner

1. **Under rule 0, which skills win?** Recommended: as in rule 4. I's skills win unless they are empty, so a board that sends tags without a description still updates them, and a detail-only skills list isn't wiped by a run that fetched no detail.
2. **Under rule 0, which work mode wins?** Recommended: as in rule 4. S's mode stays only when I's is `unknown`, so signals that don't come from the description keep their precedence and null modes still get filled.
3. **Order against the ranking-speed plan?** Recommended: release it after the ranking-speed hotfix and before Trommel 0.7.0. The two plans' code doesn't depend on each other, so this is only a release order.
4. **Guard a merge takeover too?** Two views:
   - Plan review (Opus 5.5): exclude it, so a takeover writes the new source's text along with its `raw_data` and URLs.
   - Trommel (second follow-up): guard it. It is the same posting from another source, and it happens only once the stored row is stale.
   Recommended: guard it, as written above. The full text is worth more to the user than matching provenance, and nothing reads `raw_data`'s description.
