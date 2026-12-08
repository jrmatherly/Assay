# Dice relistings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Finished 2026-12-08 (owner: close; the waiting production checks are tracked in the session handoff, not here). Released as v0.3.19 (signed tag on `1b3eb37`, CI 48181657245, release run 48183008477), live 23:20 UTC. Production: migrate created `posting_fingerprint` and `jobs_site_posting_fingerprint_idx`; the 23:30 sync prints `fingerprintTakeovers=0`, expected until Ever Jobs 0.10.0 sends fingerprints. Built as planned except: `sameFingerprint` shipped as `samePosting`, which also matches the copy a row took over after an edit changed its fingerprint (second review), and an existing id marks its fingerprint for its batch (final review). Commits `f28c1da`..`1b3eb37`.

**Goal:** When Dice relists a posting under a new id, Assay updates the stored row instead of adding a second row, using Ever Jobs' `postingFingerprint`.

**Architecture:** Ever Jobs (Trommel 0.10.0, Spec 10043) sends `postingFingerprint` on Dice jobs. Assay stores it in a new column `jobs.posting_fingerprint` with a partial index on `(site, posting_fingerprint)`. A job whose id is new and whose `(site, fingerprint)` matches a stored row takes that row over at once through the existing merge path (spec 01a D2): the row's `id`, `external_id` and `created_at` stay, and `raw_data.id`, the URL, the posted date and the rest of the content become the new posting's. A row only ever moves to a newer copy of its posting (F-b), and within one run two fresh copies of a posting get one row (F-h). An existing id is always written under itself (D23 unchanged).

**Tech Stack:** TypeScript, Drizzle ORM (Postgres 18), zod, Jest.

**Spec:** `docs/specs/01a-full-and-keyword-sync/spec.md` (D2, D23, FR-6, FR-9). This plan adds D36 there. The field's definition is Trommel's Spec 10043 (plan 11, Phase 7), summarised below.

## The field (from Trommel, verbatim facts)

- `JobPostDto.postingFingerprint?: string`, `"v1:"` + 64 lowercase hex (SHA-256). Absent (never empty) when not computed. Never compare different versions.
- Sent only by Dice's search-API path. Absent from Dice's HTML and browser fallbacks, from every other source, and when `DICE_FOLD_COPIES=false`. Trommel tells Assay before any other board sends it.
- Same site + equal value = the same posting.
- Within one search, Ever Jobs folds equal fingerprints into one job (`vacancyCount` = n when n > 1). It keeps the earliest `postedDate` (else `modifiedDate`, missing last), then the smallest id as a string. The kept id is stable only among the copies one search sees, so a group split across pages or keyword searches can arrive under a different id.

## Global Constraints

- Every rule in `.claude/rules/jobs-sync.md` "Writing jobs" holds: `withBoundedJobsInsert`, `createdAt: JOBS_CREATED_AT`, the conflict set never touches `created_at`, at most 250 rows per statement, the description guard (`GUARDED_COLUMNS`) applies to every write, including this takeover.
- `drizzle-kit push` matches indexes by name only (`.claude/rules/database.md`). The new index gets a new name and is never renamed later.
- Fingerprint format accepted: `/^v\d+:[0-9a-f]{64}$/`. Anything else is dropped at the client schema (as malformed optional fields already are), never stored.
- A fingerprint is compared only together with `site`. Different versions never compare equal because the prefix is part of the value.
- No change to the cross-source dedupKey rules (D2, D23) beyond what D36 states.
- Tests: `pnpm test <flags> <path>`, never `pnpm test -- …`. The integration suite runs with `JOBS_SYNC_IT_DATABASE_URL=<…_test url> pnpm test --runInBand <path>`.

## Design decisions

| # | Decision | Why |
|---|---|---|
| F-a | Takeover is immediate, not after `MERGE_TAKEOVER_DAYS` | Equal fingerprints are the same posting on the same board, so there is no second source to flip between. The owner's earlier choice ("takes it over at once"). |
| F-b | A row only ever moves to a newer copy of its posting. When the stored and incoming fingerprints are equal (incoming non-null) and the incoming id differs from the stored `raw_data->>'id'`, content is written only if the incoming `(date_posted, id)` is greater than the stored pair (null dates lowest, ids compared as text); otherwise the row gets the last-seen refresh only. This holds for the row's own id and for a fingerprint merge alike | Keyword runs fire every 15 minutes on different terms, and Ever Jobs folds a group to its earliest copy, so runs alternate between the old and the new id. Without a one-way rule the row flips on each alternation, a full rewrite each time (review C1). Newest wins, to match F-d. D23 is unchanged: an existing id always takes its own path. |
| F-c | Store the fingerprint in its own column `posting_fingerprint`, kept when a run sends none (`KEPT_WHEN_ABSENT_COLUMNS`) | A column is indexable without detoasting `raw_data`, and "kept when absent" stops Dice's HTML fallback (no fingerprint) from clearing it. |
| F-d | The relisted posting's date, URL and content replace the stored ones; `created_at` stays | The owner's earlier choice. `created_at` staying means job alerts do not re-send a relist. |
| F-e | A stored row that matches by fingerprint but holds another source's content (a D2 takeover since) is not matched | The lookup is by `(site, fingerprint)`, and a D2 takeover rewrites `site`. |
| F-f | When several stored rows share a `(site, fingerprint)`, the takeover goes to the lowest `jobs.id` | Deterministic, and the oldest row is the one favorites and applications most likely point at. |
| F-g | Existing duplicate rows (280 Dice groups, 362 extra rows) are not merged or deleted by this plan | Most of the 280 are not exact copies (research below: only 5 of 20 sampled groups share a description, and Trommel's live sample found 6 of 7 same-title groups were different roles), so a fingerprint never joins them. For exact copies, Ever Jobs 0.10.0 sends only the earliest copy when a search sees several, so a stored newer copy stops being seen: it gets the "Not seen recently" badge after 14 days, ranks below live jobs in Best for me (A6), and the cleanup deletes it once both `updated_at` and `date_posted` are 90 days old. Copies split across searches keep both rows. A transition run can add one more: a relisted id that arrives before its stored row has the fingerprint gets a row of its own. A merge-and-delete tool would need the reference guard (`JOB_REFERENCES`) and its own plan; recount a week after release first. |
| F-h | Within one run, a fresh job whose `(site, fingerprint)` another job already settled this run is a kept merge (no write) | Stops two fresh copies of one posting from getting two rows when Ever Jobs splits a group across searches. Kept in a run set committed after the batch's writes, like the dedupKey marks, so a failed write never hides a posting (review C2). Existing ids are never dropped. |

## Review Focus

1. Runs alternate between the old id and the new id (one per run, both orders): after the first takeover the row is never rewritten back to the older copy, only refreshed (F-b).
2. The old id (an existing id) and the new id arrive in the same batch: one row in the upsert, never two rows with the same `externalId` (Postgres refuses "cannot affect row a second time").
3. A Dice job arrives without a fingerprint (HTML fallback): the stored fingerprint stays, and no lookup runs.
4. A fresh Dice job with a fingerprint and a `dedupKey` matching another source's row: the fingerprint match wins when one exists; otherwise the D2/D23 rules run unchanged.
5. A takeover whose new posting sends a snippet while the row holds a complete description: the description guard keeps the stored text (same as any write).

---

### Task 1: Carry and store the fingerprint

**Files:**
- Modify: `packages/jobs-api/src/types.ts` (the `JobPostDto` interface near `dedupKey` at :161, and `JobPostSchema` near :242)
- Modify: `packages/db/src/schema/jobs.ts` (column next to `rawData` at :107; index in the table's index list at :113-140)
- Modify: `packages/db/src/ensure-columns.ts` (`ensureJobsColumns`: add `ADD COLUMN IF NOT EXISTS posting_fingerprint text` beside `description_complete`, as every earlier `jobs` column did; the index stays with `drizzle-kit push`)
- Modify: `packages/triggers/src/map-job.ts` (`mapJobToDb`)
- Modify: `packages/triggers/src/ingest/job-store.ts` (`KEPT_WHEN_ABSENT_COLUMNS` at :284)
- Modify: `packages/triggers/src/ingest/testing/fake-store.ts` (mirror the kept-when-absent rule)
- Test: `packages/jobs-api/src/types.test.ts`, `packages/triggers/src/map-job.test.ts`, `packages/triggers/src/ingest/job-store.test.ts`, `packages/triggers/src/ingest/job-store.integration.test.ts`

**Interfaces:**
- Produces: `JobPostDto.postingFingerprint?: string`; `jobs.postingFingerprint` (`text("posting_fingerprint")`, nullable); index `jobs_site_posting_fingerprint_idx` on `(site, posting_fingerprint)` `WHERE posting_fingerprint IS NOT NULL`; `JobRow.postingFingerprint: string | null`.

- [x] **Step 1: Write the failing tests.**
  - `types.test.ts`: "keeps a well-formed postingFingerprint": `parseJobPost({ ...base, postingFingerprint: "v1:" + "a".repeat(64) })` keeps it. "drops a malformed postingFingerprint" for `""`, `"v1:ABC…"` (uppercase), `"v1:" + "a".repeat(63)`, `"sha256:" + "a".repeat(64)`, `42`: the field is `undefined` and the job still parses.
  - `map-job.test.ts`: `mapJobToDb` sets `postingFingerprint` to the value, and to `null` when absent.
  - `job-store.integration.test.ts`: "keeps the stored posting fingerprint when a run sends none": insert with a fingerprint, upsert the same job without one, read back the same fingerprint, and the second upsert returns no written row.
- [x] **Step 2: Run them; they fail** (unknown field / column).
- [x] **Step 3: Implement.** Schema field `postingFingerprint: z.string().regex(/^v\d+:[0-9a-f]{64}$/).optional().catch(undefined)`. Column and partial index as in Interfaces. `mapJobToDb` copies the field. Append `jobs.postingFingerprint` to `KEPT_WHEN_ABSENT_COLUMNS` (it then rides `incomingKept`, the read-ahead and `contentChanged`, so the first sync after deploy writes each Dice row once to fill it). Mirror in `FakeJobStore`.
- [x] **Step 4: Run the four test files; they pass.** Also `pnpm db:push` against a scratch `_test` database twice: the second push reports no changes.
- [x] **Step 5: Commit** `feat(sync): store Ever Jobs' posting fingerprint`.

### Task 2: Find a stored row by fingerprint

**Files:**
- Modify: `packages/triggers/src/ingest/job-store.ts` (the `JobStore` interface near :101 and its Drizzle implementation)
- Modify: `packages/triggers/src/ingest/testing/fake-store.ts`
- Test: `packages/triggers/src/ingest/job-store.integration.test.ts`

**Interfaces:**
- Produces: `findByFingerprint(keys: Array<{ site: string; fingerprint: string }>): Promise<Map<string, ExistingJobRef>>`, keyed by `fingerprintKey(site, fingerprint)` (exported, `` `${site}\u001f${fingerprint}` ``). For each key, the row with the lowest `jobs.id` among rows with that exact `site` and `posting_fingerprint` (F-f). One query for the whole batch; an empty input runs no query.

- [x] **Step 1: Failing integration test** "finds the oldest row of a site with a fingerprint": rows A (dice, fp1, id 1), B (dice, fp1, id 2), C (other-site, fp1). `findByFingerprint([{site:"dice",fingerprint:fp1},{site:"dice",fingerprint:fp2}])` returns one entry, A's `externalId`.
- [x] **Step 2: Run; it fails.**
- [x] **Step 3: Implement** with `DISTINCT ON (site, posting_fingerprint) … ORDER BY site, posting_fingerprint, id` over `(site, posting_fingerprint) IN (…)`, returning the same fields `findExisting` returns. Fake store mirrors it.
- [x] **Step 4: Run; it passes.** `EXPLAIN` the query on the `_test` database with 1,000 dice rows: an index scan on `jobs_site_posting_fingerprint_idx`.
- [x] **Step 5: Commit** `feat(sync): look up stored jobs by posting fingerprint`.

### Task 3: Take a stored row over by fingerprint

**Files:**
- Modify: `packages/triggers/src/ingest/ingestor.ts` (`persistBatch` at :496, `countWrite` at :1006, `emptyCounters`, `IngestCounters`)
- Modify: `packages/triggers/src/ingest/job-store.ts` (`upsertChangedPredicate` at :352, `isMergeRow` at :361, `contentChanged` at :372, `buildWriteNeedsQuery` at :462)
- Modify: `packages/triggers/src/ingest/testing/fake-store.ts`
- Modify: `packages/triggers/src/ingest/run-sync.ts` (summary line at :655)
- Test: `packages/triggers/src/ingest/ingestor.test.ts`, `packages/triggers/src/ingest/job-store.test.ts`, `packages/triggers/src/ingest/job-store.integration.test.ts`, `packages/triggers/src/ingest/run-sync.test.ts`

**Interfaces:**
- Consumes: `findByFingerprint`, `fingerprintKey` (Task 2); `jobs.postingFingerprint` (Task 1).
- Produces: counter `fingerprintTakeovers` (of `mergedWrites`, not a bucket: fingerprint merges the upsert actually wrote), logged as `fingerprintTakeovers=`.

Behaviour (`add` does not change; existing ids always take step 1, D23):
- `persistBatch`, before pass 1: one `findByFingerprint` call for the batch's fresh jobs that carry a fingerprint, keyed with the stored `site` (`jobs.site` is stored as sent, `map-job.ts:31`). Merge the result into `stored` as pass 2 does (`:558-564`), so `geocodeRows` and `sortByNeed` see the owner as existing.
- Pass 1, for a fresh job with a fingerprint, before `isCopy` and the dedupKey owner:
  - its in-run key (`fingerprintKey(this.siteOf(job), fp)`) is already settled this run (F-h), or its matched owner is already in `targets` (that row is in this batch, review H1): a kept merge, counted in `duplicatesMerged` once, no row;
  - it matches a stored row: a merge onto it (`row.externalId = owner`, added to `targets`, `mergedTargets` and a new `fingerprintTargets` set). It never waits for `mergeMayTakeOver`. Its dedupKey marks are counted as kept for its site.
  - Either way, the in-run key is marked in a batch-scoped set committed with `keys.commit()` and withdrawn for rows in `failed`.
- Counting stays in `countWrite` (`:1006`): a fingerprint merge is already in `mergedTargets`, so it lands in `duplicatesMerged` once; `fingerprintTakeovers` is incremented beside `mergedWrites` when the target is also in `fingerprintTargets` (review H2). Never count it in pass 1.
- Two SQL helpers beside `isMergeRow` (:361), both reading the raw incoming value, never `incomingKept` (review M1):
  - `sameFingerprint(alias)`: `incoming.posting_fingerprint IS NOT NULL AND incoming.posting_fingerprint = jobs.posting_fingerprint AND incoming.site = jobs.site`.
  - `olderCopy(alias)`: `sameFingerprint AND (incoming.raw_data ->> 'id') IS DISTINCT FROM (jobs.raw_data ->> 'id') AND (coalesce(incoming.date_posted, '-infinity'), incoming.raw_data ->> 'id') < (coalesce(jobs.date_posted, '-infinity'), jobs.raw_data ->> 'id')` (F-b).
- A newer copy also counts as changed: `contentChanged` gains `OR (sameFingerprint AND (jobs.raw_data ->> 'id') IS DISTINCT FROM (incoming.raw_data ->> 'id'))`, so a takeover whose content columns all match still records the new id (review M3).
- The merge branch is judged in three places, and all three change together. A merge row with `sameFingerprint` is judged like the row's own source; `olderCopy` turns any write into at most a refresh, in both branches; every other merge row is unchanged:
  - `upsertChangedPredicate` (:352): `CASE WHEN isMergeRow AND NOT sameFingerprint THEN takesOverOwner WHEN olderCopy THEN false ELSE contentChanged OR lastSeenStale END`. `false`, not `lastSeenStale`: the full upsert would rewrite the row with the older copy's content. The read-ahead below routes an older copy to the narrow refresh instead; only when the read-ahead fails does the row miss that run's refresh.
  - `buildWriteNeedsQuery` (:462) has its own copy of the CASE, not a call to `upsertChangedPredicate`: its `write` (:476) becomes `CASE WHEN isMergeRow AND NOT sameFingerprint THEN takesOverOwner WHEN olderCopy THEN false ELSE contentChanged END`, and its `refresh` (:477) `CASE WHEN isMergeRow AND NOT sameFingerprint THEN false ELSE lastSeenStale END`.
  - `needOf` in `packages/triggers/src/ingest/testing/fake-store.ts` (:105): the merge early return applies only when the fingerprints differ, and an older copy answers `refresh` or null.

- [x] **Step 1: Failing tests.**
  - `ingestor.test.ts` (fake store):
    - "a relisted id takes the stored row over at once": stored row `dice-1` (fp1, updated today); run sends `dice-2` (fp1, new URL, later `datePosted`). One row; its `external_id` `dice-1`, `raw_data.id` `dice-2`, URL and `datePosted` from `dice-2`; `duplicatesMerged` 1, `mergedWrites` 1, `fingerprintTakeovers` 1, `inserted` 0.
    - "never moves a row back to an older copy": stored `dice-1` taken over by `dice-2` (later `datePosted`); a later run sends only `dice-1` (an existing id): the row keeps `dice-2`'s URL and `raw_data.id`, `updated` 0 (refresh only when stale).
    - "two fresh copies in one run get one row": `dice-2` and `dice-3` (fp1, no stored match), across two batches (`batchSize: 1`): one row, `duplicatesMerged` 1.
    - "a failed write does not hide the next copy": the first copy's batch fails (store throws); the second copy, in the next batch, gets the row.
    - "an existing id and its relist in one batch make one upsert row": stored `dice-1` (fp1); one batch sends `dice-1` without a fingerprint and `dice-2` with fp1: `upsertBatch` gets one row for `dice-1`, `duplicatesMerged` 1.
    - "a transition run keeps the stored row's own id": stored `dice-1` with a null fingerprint; the run sends `dice-2` (fp1) then `dice-1` (fp1): `dice-1` is written under itself and gains fp1; `dice-2` gets a row of its own (F-g).
    - "a job without a fingerprint follows the dedupKey rules": unchanged behaviour of an existing D23 case with the fingerprint absent.
    - "a fingerprint match wins over another source's dedupKey owner": stored `other-9` (site other, key K) and `dice-1` (fp1, key K); `dice-2` (fp1, key K) merges onto `dice-1`.
    - "a fingerprint on another site is not a match": stored `x-1` (site x, fp1); `dice-2` (fp1) gets its own row.
  - `job-store.integration.test.ts`: "a fingerprint takeover is written at once and keeps created_at": real Postgres, stored row updated an hour ago; the merge row is written; `created_at` unchanged; a second identical upsert writes nothing. And "a takeover keeps a complete description against a snippet" (Review Focus 5).
  - `job-store.test.ts`: both `upsertChangedPredicate()` and `buildWriteNeedsQuery(rows)` name `posting_fingerprint` inside their merge branch.
  - `job-store.integration.test.ts`: "the read-ahead and the upsert agree on a fingerprint takeover": for a fingerprint merge row onto an unchanged-content row last seen 8 days ago, `findWriteNeeds` answers `refresh`; onto a row whose URL differs it answers `write`; for an older copy it answers `refresh` (stale) or nothing, never `write`.
  - `run-sync.test.ts`: the summary line contains `fingerprintTakeovers=1`.
- [x] **Step 2: Run; they fail.**
- [x] **Step 3: Implement** as described above. The run set of settled fingerprint keys sits beside `keptKeys`; the probe cache reset (`resetProbeCache`) does not clear it.
- [x] **Step 4: Run the four files; they pass.** Then the whole `packages/triggers` suite and the opt-in integration suite (`--runInBand`).
- [x] **Step 5: Commit** `feat(sync): a relisted Dice posting takes its stored row over`.

### Task 4: Spec, rule and release

**Files:**
- Modify: `docs/specs/01a-full-and-keyword-sync/spec.md` (new D36 after D35 near :627; FR-6 and FR-9 rows; a pointer from D23's trade-offs)
- Modify: `.claude/rules/jobs-sync.md` ("Writing jobs": one bullet, rule + why + tests)
- Modify: `docs/upstream-review/deviations.md` only if the change touches a file a row names (check; none expected)

- [x] **Step 1: Write D36**: the field, F-a to F-h in prose, and the measured numbers (280 same-site Dice groups, 362 extra rows; Trommel's 2-search sample: 1 fingerprint group of 6 versus 9 company+title+location groups of 22 rows, mostly different roles).
- [x] **Step 2: FR-9** gains `fingerprintTakeovers`; FR-6 gains the fingerprint step before the dedupKey step.
- [x] **Step 3: Rule bullet** in `.claude/rules/jobs-sync.md` naming the tests from Task 3.
- [x] **Step 4: Full local checks**: `pnpm lint`, `pnpm check-types`, `pnpm test`, the opt-in integration suites, E2E.
- [x] **Step 5: Commit** `docs(sync): D36, a relisted posting takes its row over by fingerprint`. Release as the next patch (v0.3.19) after the owner's yes. The change is additive: it does nothing until Trommel 0.10.0 sends the field, so it can ship before or after that deploy.
- [ ] **Step 6 (tracked in the session handoff): Production check after both are live** (home-cluster, read-only): a run summary with `fingerprintTakeovers` > 0 within a day; the count of new same-site Dice duplicate groups created after the deploy is 0 for fingerprinted rows; Dice rows with a non-null `posting_fingerprint` grow towards all Dice rows from the search API. A week later, the Decision 1 recount: groups of Dice rows sharing one `posting_fingerprint`, and how many of them are older than 14 days unseen.

## Scope notes

- The fingerprint branch also covers today's D23 content match (`storedOwnerFor`, `ingestor.ts:813`): a Dice job merging back onto a row whose content it took over through D2. With the fingerprint kept, such a row is judged as its own source (weekly refresh) instead of by the 14-day takeover window. D36 states this (review M2).
- The first sync that sees each stored Dice row with a fingerprint rewrites it once (`updated`, a non-HOT update with its side row). At most the 6,035 Dice rows stored on 2026-12-08 (measured), spread over the keyword rotation; rows Ever Jobs takes from Dice's HTML or browser fallback never get one, because that path sends no fingerprint (the stored rows with `/direct-apply/` URLs and no `guid` look like that path; inferred).
- Newest wins and Ever Jobs' fold pull in opposite directions on purpose. Ever Jobs sends the earliest copy while a search sees several, so Assay mostly sees a newer copy alone once the older one has left Dice's results; that is when the row moves to it, and its link is the live one. A row can still point at a newer copy that Dice removes while the older copy stays; the older copy then only refreshes the row. Accepted as rare (inferred: a recruiter who reposts keeps the newer copy).

## Rollback

- Rolling back to v0.3.18: skip the old release's migrate job. Its `drizzle-kit push` would propose dropping `posting_fingerprint` and `jobs_site_posting_fingerprint_idx`, wait for confirmation and fail after 300 s (`.deploy/web/Dockerfile`), as with `description_complete`.
- The old code ignores the column. Relisted ids get rows of their own again, as before this plan. Rows already taken over keep the new id in `raw_data.id`; the old code writes a later arrival of the old id under itself (D23) and merges a later arrival of the new id onto the row that holds its content when it carries the same dedupKey (`storedOwnerFor`, `ingestor.ts:813`), else gives it a row of its own, so nothing breaks.

## Research findings (2026-12-08)

Sources: production read-only queries by the infrastructure session (2026-12-08 18:5x and 20:55 UTC), Trommel's plan 11 findings (`docs/plans/2026-12-08-plan-11-findings.md` in the Trommel repo) and its Dice plugin (`packages/plugins/source-dice/src/`), and Assay's code. Dice's own employer documentation could not be read (its help pages answered 404 and web search was unavailable), so Dice's repost policy below is inferred from data.

- **Copies are mostly not exact.** 280 Dice groups share company, title and location, but in a 20-group sample only 5 had identical descriptions (copies 13.5 to 40 h apart, one group 12-05, 12-06, 12-08). Trommel's 200-job live sample had 7 such groups: 6 different roles (different pay, `Job#` numbers, summaries) and 1 exact copy group (Genesis10, 6 copies in 35 s). The fingerprint is right to match only exact content; the expected gain is the exact-copy share, not 280 groups (measured).
- **A repost is a new id; an edit is not.** Dice's API has no requisition or repost link. An edit moves `modifiedDate` under the same id (143 of 200 jobs); a repost gets a new `id`, `guid` and `postedDate`. Both copies stay live for at least 13.5 to 40 h (measured in Trommel).
- **Listings run about 31 days from the last change.** On the saved job pages `validThrough` = `modifiedDate` + 31 days (measured on 3 pages; the general rule is inferred).
- **`datePosted`** is Dice's `postedDate`, else `modifiedDate` (`dice.service.ts:103`), so an edit never moves it; only a repost does.
- **Ever Jobs keeps the earliest copy** when one search sees several (`foldDiceCopies`, `dice.fingerprint.ts:56-72`); `DICE_FOLD_COPIES` reads true unless set to false (`dice.fingerprint.ts:14-19`).
- **What the posted date drives in Assay** (measured): search and Best for me order by `date_posted desc nulls last` (`job-search-filters.ts:81`, `best-for-me.ts:86`), the `postedWithinDays` filter (`job-search-filters.ts:65`), the freshness label (`freshness.ts:52`), the cleanup (`cleanup.ts:167`) and the alert "posted recently" bound (`job-alerts.ts:544`). Alerts pick jobs by `created_at` (`job-alerts.ts:542-543`), which a takeover keeps, so a merged relist is never mailed again; today each relist is a new row and is mailed as new.
- **Duplicates cost evaluations.** Each stored copy shows in Best for me and search and spends its own scoring (Trommel findings, from `best-for-me.ts:61-91`), so merging copies also saves automatic-scoring allowance.
- **Trommel 0.10.0** has its release commit made and is not pushed, tagged or deployed (Trommel handoff, 2026-12-08). Its coordinator asked whether to set `DICE_FOLD_COPIES=false` until Assay's takeover ships.

## Decisions (approved by the owner, 2026-12-08)

1. **F-g, existing duplicates: leave them.** Most are different roles, which must stay. Exact copies fade on their own once 0.10.0 folds them (badge at 14 days, cleanup at 90). Recount same-site Dice groups whose rows share a `posting_fingerprint` a week after both releases; plan a merge tool only if that count is material (more than ~50 groups).
2. **F-d, posted date: show the newer copy's date, URL and id (newest wins, F-b).** The row then shows the listing it links to. Because Ever Jobs sends the earliest copy while both are live, the move happens mostly when the older copy has left Dice, so the newer link is the live one. `created_at` stays, so alerts do not resend a relist.
3. **Release timing: no ordering is needed; ship v0.3.19 when it is ready, and keep `DICE_FOLD_COPIES` on (the default) when 0.10.0 deploys.** Folding without Assay's takeover only removes copy ids from the stream (fewer new duplicate rows); the fingerprint already lands in `raw_data` (the client keeps unknown fields), and Assay's first write after v0.3.19 fills the column. Turning folding off would let every exact copy in a search become a row until Assay ships, which is today's behaviour and gains nothing. Tell the Trommel coordinator this when the plan is approved.

## Open questions

None left open by the research. Dice's written repost policy is still unread (help pages 404, web search unavailable); re-check it if the post-release recount shows rows moving to dead links.
