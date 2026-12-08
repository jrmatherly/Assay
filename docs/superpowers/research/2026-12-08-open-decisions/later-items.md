# Three deferred "Later" items: recommendations (2026-12-08)

Read-only research for the open-decisions plan. Production numbers are the ones home-cluster measured on v0.3.13 (2026-12-08 03:01 UTC); nothing here was run against production. One local probe was run on a throwaway Postgres 18.7 database (dropped afterwards).

| # | Item | Recommendation |
| --- | --- | --- |
| 1 | Drop the no-side-row fallback, fill at the end of each sync | **Keep the fallback for now.** The spec below is ready for when the trigger fires. |
| 2 | Autovacuum on `job_search_terms` and `jobs` | **Do it now:** a one-off `ALTER TABLE … SET (…)` in production (owner yes), not in the schema. Values below. |
| 3 | A complete text taking over an incomplete owner | **Wait for data.** Add one counter so the data exists; the rule waits for a trigger. |

The three interact. Item 2 only speeds up the fallback's anti join: it is the only index-only scan of the two primary keys in these queries. If item 1 ever ships, item 2 becomes housekeeping (bloat, planner statistics) and stops mattering for latency.

## 1. The no-side-row fallback

### What it costs and what it buys

- Cost: about 20–25 ms in each of searchJobs rows (61 ms), searchJobs count (46 ms) and Best for me's `skill_points` (203 ms total). All three are already within budget (Best for me ≤ 300 ms; searchJobs' own target is about 60 ms, and rows sits at 61).
- Rows found in production: 0 (G1 check 6). It is pure overhead today.
- What it buys: a job whose side row is missing still matches by its stored skills (skill-matching plan, Review Focus 4).

### When a job has no side row

- **The normal window is milliseconds to about a second.** The ingestor commits the `jobs` upsert, then calls `writeSearchTerms(written)` in the same batch (`packages/triggers/src/ingest/ingestor.ts:590` and `:619`). `writeSearchTermsFor` (`packages/triggers/src/ingest/job-store.ts:711`) reads the rows back and upserts in chunks of 250. On `perf_test` a 250-row write took 1,330 ms (ranking-speed plan, Task 1). Only a new job is affected: a changed job keeps its old side row, so it has stale terms, not a missing row.
- **The failure window is up to the next fill.** A failed side-row write is only reported: `recordError` adds a message (`ingestor.ts:965-972`) but doesn't count an error, and the run's `ok` ignores it (`run-sync.ts:337`). The job write is never repeated. Those jobs stay without a row until `POST /api/cron/fill-search-terms` runs. Today nothing schedules it; after C3 it runs daily at 03:30 UTC, so the worst case is about 24 hours. The fallback keeps those jobs findable by their listed skills during that time. Without it, they drop out of skill filters and earn 0 skill points.
- **Rollout:** every release since v0.3.9 writes side rows, so the "inserted by older code during a rollout" case in Review Focus 4 now applies only to a rollback below v0.3.9.

### What dropping it would break

- **Dev and E2E seeds.** `packages/db/src/seed.ts` inserts jobs with skills and never writes `job_search_terms`. CI runs `pnpm db:seed` (`.github/workflows/ci.yml:262-265`) and nothing else, so every seeded job relies on the fallback today, including the authed "recommended" spec's `targetSkills: ["TypeScript", "React", "Node.js"]` user (`tests/e2e/authed/recommended.authed.spec.ts:39`). The seed can't fill the rows itself: `@ever-hust/db` doesn't depend on `@ever-hust/utils` (`skill-sql.ts` header: the migrate image builds the package alone), and `@ever-hust/triggers` depends on `db`, so calling the fill from the seed would create a dependency cycle.
- **Tests that pin the fallback** (each rewritten or inverted):
  - `packages/triggers/src/work/fill-search-terms.integration.test.ts:111-122` (an "unfilled" job matches `Python`), `:128` (null, empty or scalar skills without a side row), and `:171` (the cost bound).
  - `apps/web/lib/__tests__/best-for-me.integration.test.ts:262-265` (`unindexed` earns 5).
  - `apps/web/lib/__tests__/best-for-me.test.ts:74`, `packages/ai/src/tools/search-jobs.test.ts:67` and `apps/web/lib/__tests__/v1-jobs-filters.test.ts` (SQL shape).
- **Rules and docs:** Review Focus 4 in the completed skill-matching plan (record the reversal, don't edit history), the `skill-sql.ts` header and `jobListsAnySkill` doc, the `skillPointsTable` doc, and the matching bullets in `.claude/rules/web-ui.md`, `.claude/rules/ai-chat.md` and `.claude/rules/jobs-sync.md` (the "no row falls back to the stored skills" wording, also in the `writeSearchTerms` doc comment).

### Recommendation: keep it, with a trigger to reopen

The gain is real (about 10–40% of each query), but every query is within budget, and A4, A5 and B1 (v0.3.15) will change Best for me's cost anyway. Dropping the fallback removes the only safety net for a silent side-row failure, and it costs a seed change, about eight test sites and four rule texts. Item 2 recovers part of the cost with no code change.

**Reopen when** either of these holds:

- After v0.3.15's production `EXPLAIN (ANALYZE, BUFFERS)`, Best for me is over 250 ms or searchJobs rows is over 80 ms, and the fallback is still about 20 ms of it.
- C3's daily fill reports `written > 0` on several days, which would mean side-row writes fail in production.

The first condition argues for dropping the fallback; the second argues for keeping it and fixing the failures. C3's CronJob log already carries `written`, so the plan only needs to say where to look.

### Spec, for when it reopens (one task, one release)

**Files:**
- `packages/triggers/src/ingest/run-sync.ts` (or the route's run wrapper): after the last batch, call `runFillSearchTerms({ budgetMs })` with a small budget (about 30 s) and put `written`, `remaining` and `flushFailures` in the summary. A failed fill is reported, never fails the run. Its anti-join read costs about the same 20 ms, once per run instead of once per query.
- `packages/db/src/skill-sql.ts`: delete `jobListsAnySkill` and update the header comment.
- `packages/ai/src/tools/search-jobs.ts:25` and `apps/web/app/api/v1/jobs/route.ts:104`: drop the fallback arm.
- `apps/web/lib/best-for-me.ts:170-190`: drop `missing` and the second `listed_hits` branch.
- Seeds: a `fill-search-terms` script in `packages/triggers` (tsx, calls `runFillSearchTerms` until `remaining` is 0). The root `db:seed` runs it after `@ever-hust/db`'s seed, so CI step `:262` and local dev fill with no new step.
- The test sites and rule texts listed above.

**Tests:**
- A job without a side row never matches and never errors, the inverse of today's "unindexed" and "unfilled" cases.
- The sync's end-of-run fill writes the row for a job whose `writeSearchTerms` failed (`FakeJobStore` with a failing `writeSearchTerms`, then the summary shows `written: 1`).
- After `pnpm db:seed` on a throwaway database, `select count(*) from jobs j where not exists (select 1 from job_search_terms t where t.id = j.id)` is 0.
- The E2E "recommended" spec passes unchanged.

**Release note:** run the fill to `remaining = 0` right before deploying (G1 check 6 already shows 0).

## 2. Autovacuum on `job_search_terms` and `jobs`

### Why the heap fetches grow

An index-only scan reads the heap for every tuple on a page whose visibility-map bit is clear, and only VACUUM sets that bit again. Each sync batch upserts side rows, and since the upsert changes the GIN-indexed `terms` and `skill_keys`, each one is a non-HOT update that clears the bit on two pages. With the defaults (`autovacuum_vacuum_scale_factor` 0.2, threshold 50), `job_search_terms` waits for 50 + 0.2 × 48,649 ≈ **9,780** dead tuples. At the measured rate (1,084 dead between 21:21 and 03:01, about 190 an hour) that is about **2 days** between vacuums.

The bits clear fastest just after a vacuum. Heap fetches on `job_search_terms_pkey` reached 18,374 about 4.4 hours after the 21:21 autovacuum (about 4,200 an hour), then grew only 1,508 in the next 79 minutes, while the share of all-visible pages fell to 2,050 of 2,820 (73%). An 8-hour interval would recover little; vacuuming about every 2 hours keeps the fetches in the low thousands.

### Values

Per-table storage parameters (Postgres 18 accepts all of these):

```sql
ALTER TABLE job_search_terms SET (
  autovacuum_vacuum_scale_factor = 0.005,
  autovacuum_vacuum_threshold = 150,          -- 150 + 0.005 × 50k ≈ 400 dead → about every 2 h at 190/h
  autovacuum_vacuum_insert_scale_factor = 0.01 -- 1,000 + 500 ≈ 1,500 inserts (default 0.2: 11,000)
);
ALTER TABLE jobs SET (
  autovacuum_vacuum_scale_factor = 0.01,
  autovacuum_vacuum_threshold = 200,          -- ≈ 700 dead; the weekly last-seen refresh alone is about 300 updates an hour
  autovacuum_vacuum_insert_scale_factor = 0.01
);
```

- **Analyze stays at the default** (0.1). VACUUM already refreshes `reltuples` (48,649 against 50,187 rows, a 3% drift), and ANALYZE on `job_search_terms` detoasts the sampled `terms` arrays (131 MB of TOAST) to build element statistics, which costs far more than the drift.
- **TOAST stays at the default.** Index-only scans consult the main table's visibility map only.
- **Cost of each run:** the heap is small (22 MB, and the visibility map lets vacuum skip clean pages). Each run that removes dead tuples also scans the two GIN indexes (172 MB together), and GIN's cleanup pass reads the whole index too. That goes through vacuum's ring buffer (`vacuum_buffer_usage_limit`, 2 MB by default), so it doesn't flush `shared_buffers` (128 MB). Expect a few seconds each, about 12 times a day. If the autovacuum log shows that is too much, raise the threshold to 400 (about every 3 h).
- **Measuring the result:** for the first week, add `log_autovacuum_min_duration = 0` to both tables (also a storage parameter), then `RESET` it.
- **Expected gain:** the fallback's anti join goes from about 20–25 ms down toward its fresh-map cost. On `perf_test` that cost was 6 ms; production runs slower on the same plan. Estimate 5–15 ms saved per query; measure it rather than promise it.

### Where it belongs: production, as a one-off owner-approved `ALTER TABLE`

- **Drizzle can't declare it.** `pgTable` in drizzle-orm 0.45.4 has no table storage parameters; only materialized views take them (`pg-core/view.d.ts`).
- **`drizzle-kit push` leaves it alone (verified).** drizzle-kit 0.31.11 reads `reloptions` only for indexes and views (`bin.cjs`), never for tables. Local probe on Postgres 18.7: push to a fresh database, `ALTER TABLE … SET (…)` on both tables, push again. The second push said "No changes detected", and `pg_class.reloptions` still held every value. So, unlike the GIN `fastupdate` option, a table-level setting survives deploys and the migrate job. `pg_dump` keeps it too.
- **Not in `ensureJobsColumns` (boot).** Every pod start would take a `SHARE UPDATE EXCLUSIVE` lock on both tables, which conflicts with a running vacuum or a concurrent index build, on a 5-second budget. Dev and CI don't need these values.
- **Who runs it:** the app role owns both tables, so home-cluster can run it as `app`. It counts as a settings change, so it needs the owner's yes (Global Constraints). Undo with `ALTER TABLE … RESET (…)`.
- **What to record:** a bullet in `.claude/rules/database.md`: table storage parameters live in production only, `drizzle-kit push` ignores them (probe above), and here are the current values. Add a short section in `docs/internal/` or the plan's G-list, so a rebuilt cluster can set them again.

### Verify (read-only, home-cluster)

1. Right after the `ALTER`: `select relname, reloptions from pg_class where relname in ('jobs','job_search_terms')`.
2. After 24 hours, from `pg_stat_user_tables`: `autovacuum_count` up by about 10 on `job_search_terms` and about 10 on `jobs`, and `last_autovacuum` within the last 2–3 hours. Postgres 18 also reports `total_autovacuum_time`, which gives the time spent.
3. The share of all-visible pages, `relallvisible / relpages` from `pg_class`, stays at or above about 0.95 on `job_search_terms`.
4. Re-run q1–q4 with `EXPLAIN (ANALYZE, BUFFERS)`. Heap fetches on `job_search_terms_pkey` should be in the low thousands, not about 20,000, and the anti join should be under the 20–25 ms baseline.
5. Read the autovacuum log lines for duration and buffer use, then `RESET (log_autovacuum_min_duration)`.

## 3. A complete text taking over an incomplete owner

### The scenario

1. Source A (a board that sends a snippet or nothing, flag `false` or null) owns a row.
2. Source B is one of the four that Trommel 0.7.0 fetches full text for (Dice, Wellfound, SimplifyJobs, JobsByLevel). It sends the same posting (same `dedupKey`, another external id) with `descriptionComplete: true`.
3. B's copy can replace A's row only through a merge takeover. That happens only when A's row hasn't been refreshed for `MERGE_TAKEOVER_DAYS` = 14 (`job-store.ts:293`, `mergeMayTakeOver` at `:316`, `takesOverOwner` at `:353`). While A keeps listing the job, its weekly refresh resets that clock, so B's complete text is dropped on every run (`keptMerges++`, `ingestor.ts:529-531`).
4. Within one run, the first copy in stream order wins (`isCopy`, pass 1, `ingestor.ts:470-490`). If A's copy arrives first, B's complete copy is dropped as a copy, even for a brand-new job.

The description guard didn't cause this: before it, B's full text was dropped the same way. The guard just makes the gap visible, because the flag now says which text is better.

### How likely after Trommel 0.7.0

- It needs a cross-source `dedupKey` match where the owner is the incomplete one. Dice postings come mostly from staffing agencies and rarely appear on another source in the default categories. Wellfound is mostly its own startups. SimplifyJobs and JobsByLevel mirror company ATS postings, but the full sync's default categories leave out `ats` (`DEFAULT_FULL_SITE_CATEGORIES`, `.claude/rules/jobs-sync.md`). The refused sources (LinkedIn, BuiltIn) stop sending rows, and G5 deletes them. So the overlap is likely small: the cases left are mostly remote boards and aggregators carrying the same ATS posting.
- 0.7.0 fetches full text for only "a few jobs per scrape", so even within the overlap only some of B's copies are complete.
- Assay can't measure it today. A dropped copy isn't stored, so no production query can tell an owner that missed a complete text from one that didn't. Two proxies exist:
  - `duplicatesMerged` against `received` in the keyword runs' summary lines: an upper bound on all overlap.
  - `select site, count(*) from jobs where raw_data->>'id' <> external_id group by 1`: takeovers that did happen, a lower bound.

### Recommendation: wait for data, and add the counter now

The rule change touches the takeover predicate in three places (TS `mergeMayTakeOver`, SQL `takesOverOwner`, `FakeJobStore`) and the in-batch copy order. It also changes which source's `raw_data` and URLs a row shows. That isn't worth building for an overlap nobody has measured.

**Counter (small, no behaviour change):** add a `completeTextsKeptOut` count to the ingest counters and the run summary. Increment it where an incoming job with `descriptionComplete === true` is dropped:
- as an in-run copy (`isCopy`);
- as a kept merge onto a row being written this run (`targets.has(owner)`);
- as a kept merge onto a fresh stored owner whose `description_complete` is not true. This means adding `descriptionComplete` to `ExistingJobRef` and `findExisting`'s select.

Files: `ingestor.ts`, `job-store.ts` (`ExistingJobRef`, `findExisting`), `ingest/testing/fake-store.ts`, `run-sync.ts` (summary type), and `ingestor.test.ts`, with one case per site and one where the owner is already complete (no count).

**Trigger to build the rule:** one week after 0.7.0 deploys, home-cluster sums `completeTextsKeptOut` over the keyword and full runs. Build the takeover rule if the total is at least 1% of the complete texts received from the four sources, or at least 200 jobs a week. Otherwise close it.

**If built**, the rule: a merge row with `descriptionComplete = true` may take over an owner whose `description_complete` is not true, regardless of the 14-day window. Within one run, a later complete copy replaces an earlier incomplete kept one. No flip-flop follows, because once the owner is complete, the guard's rule 2 keeps its text against A's later snippets. The cost: the row's `raw_data`, `site` and URLs switch to B until A's next write.

## Unresolved questions

- Item 2: who runs the `ALTER`, and when? Recommended: home-cluster as role `app`, after the owner's yes, before v0.3.15's production `EXPLAIN`, so that measurement includes it.
- Item 1's second trigger: does C3's CronJob log `written` somewhere someone reads? Recommended: yes; the C3 step that asks home-cluster for the CronJob should also say "alert when `written > 0`".
- Item 3's counter: ship it with the v0.3.16 sync changes (C1/C3)? Recommended: yes, as one small task. It has to be live before 0.7.0 for the week of data to count.
