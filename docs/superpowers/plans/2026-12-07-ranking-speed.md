# Ranking Speed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Owner-approved 2026-12-07; Tasks 1–3 released (v0.3.10, v0.3.11) and verified in production 2026-12-08 (Best for me 246 ms; searchJobs 119/96 ms). Task 5 built for v0.3.13. Drafted 2026-12-07. Reviewed the same day (Opus 5.5, high) and revised: Task 2's guard can no longer error, one fallback serves all skills, the flush is a per-batch store method that covers the title index too, ranking stays one statement, and each test is labelled failing or guard. Every commit, push and tag needs the owner's yes.

**Goal:** Bring Best for me and the chat's skills search back under their 300 ms budget in production. No change to what either returns or to the ranking order.

**Architecture:** Same queries with fewer per-row costs. Task 1 keeps the planner on the GIN index. Task 2 shrinks the no-side-row fallback. Task 3 ranks ids first and matches titles through an existing index.

**Tech Stack:** Drizzle SQL in `apps/web/lib/best-for-me.ts`, `packages/db/src/skill-sql.ts` and `packages/triggers/src/ingest/job-store.ts`, Postgres 18, Jest integration tests.

## What production showed (home-cluster, read-only, 2026-12-07 21:2x and 22:05–22:20 UTC)

Right after the fill, every lookup used the GIN index:

| Query | Time |
| --- | --- |
| Best for me | 619 ms |
| searchJobs rows | 409 ms |
| searchJobs count | 268 ms |
| v1 `skills=` | 59 ms |

After three keyword syncs:

| Query | Time | Cause |
| --- | --- | --- |
| Best for me | 36,994 ms | The planner switched `job_search_terms_terms_idx` lookups to sequential scans that detoast every terms array: a Parallel Seq Scan × 92 aliases, 6 M buffer hits, CPU-bound. |
| searchJobs rows | 1,618 ms | Same cause. |
| searchJobs count | 1,535 ms | Same cause. |

- The index's planner cost per alias went from 22 to 952.
- With `enable_seqscan = off` the earlier times come back. With JIT also off, searchJobs takes 61 ms (rows) and 43 ms (count), the same as locally.
- JIT: the searchJobs rows query is costed at 503,775, which is above `jit_inline_above_cost` and `jit_optimize_above_cost` (500,000). JIT then adds about 315 ms. The per-row no-side-row fallback inflates the cost, even though it never finds a row.
- Sizes: `jobs` is 251 MB (91 MB heap). `job_search_terms` is 327 MB: 22 MB heap, 172 MB indexes, 131 MB TOAST. `shared_buffers` 128 MB, `work_mem` 4 MB, JIT on. The db pods have a 512Mi memory limit and no CPU limit.

## Production flush (owner-approved maintenance write, 2026-12-07 23:02 UTC)

`SELECT gin_clean_pending_list('job_search_terms_terms_idx')` merged 478 pending pages in 1,345 ms. Just before it, the count query still chose the seq scan. Re-timed at 23:02 UTC, before the next sync, as run 1 / run 2:

| Query | ms | Plan |
| --- | --- | --- |
| searchJobs rows | 498 / 349, of which JIT 304 | bitmap on the terms index, cost back to 48.7 |
| searchJobs count | 362 / 286, of which JIT 227 | same |
| Best for me | 675 / 516 | no JIT (cost 75,372); GIN cost per alias back to 22.29 |

- Without JIT, searchJobs takes about 45 ms (rows) and 59 ms (count). So searchJobs is over budget only because of JIT, and Best for me's 516 ms is its own scoring cost.
- Until Task 1 ships, every sync adds to the pending list. An insert cleans it once it passes `gin_pending_list_limit` (4 MB; 478 pages is about 3.7 MB), so it rises and falls rather than growing without limit. That is enough to keep the planner off the index for much of the time.
- Ownership: role `app` owns `jobs`, `job_search_terms` and its indexes, and it is the web pod's `DATABASE_URL` user. It is not a superuser. In Postgres 18 `gin_clean_pending_list` requires owning the index, not `MAINTAIN` (`ginfast.c`, `object_ownercheck`), and `app` owns it, so the app can call it.

## Local confirmation (Postgres 18, 48,000 synthetic jobs shaped like production, `pageinspect`)

- **The GIN pending list causes the switch.** About 300 inserted side rows, what three syncs write, left 168 pending pages. The planner then chose a seq scan, and production's count query went from 168 ms to 1,179 ms. `gin_clean_pending_list` restored the index plan (40 ms), and with the list kept empty, 300 more inserts stayed at 29 ms.
- **`fastupdate = off` can't live in the schema.** Declared through `.with({ fastupdate: false })`, `drizzle-kit push` drops and recreates both GIN indexes on every push, because it never sees the option as equal. Set by hand with `ALTER INDEX`, the next push rebuilds the index without it. A rebuild takes 63 s locally and blocks sync writes. So the app flushes the list itself instead (Task 1).
- **Fallback cost:** rewriting the searchJobs fallback as one uncorrelated `jobs.id in (select …)` cut the count query's estimated cost from 496,680 to 99,686, under the 100,000 `jit_above_cost`. Time stayed the same (36–38 ms).
- **Best for me variants** (exact SQL from the code, median of four warm runs):

| Variant | ms |
| --- | --- |
| v0.3.9 | 218 |
| Fallback skipped | 180 |
| …and ids ranked first, full rows fetched for 20 | 162 |
| …and the title term through `jobs_title_search_idx` (`jobs.id in (select … where to_tsvector('english', title) @@ q)`) | 105 |
| Reference: ids only, no title term | 85 |
| One-pass text-hit de-duplication | no gain (dropped) |

- **Production is about 2.8× slower** than this copy on the same plan. Inferred causes: cache (578 MB of hot data against 128 MB of `shared_buffers` and a 512Mi pod limit) and JIT.

## Global Constraints

- Ranking order and returned fields stay the same. Every existing Best for me, searchJobs and v1 test passes unchanged, except the SQL-shape assertions on parameters (`search-jobs.test.ts`, `v1-jobs-filters.test.ts`), which changed with the shared fallback.
- A job without a `job_search_terms` row still matches by its stored skills (skill matching plan, Review Focus 4).
- No index options in the schema: `drizzle-kit push` rebuilds an index whose options differ, on every push. Push twice; the second run reports no changes.
- `.claude/rules/web-ui.md`: arrays go in through `sql.param`, never a literal ORDER BY position.
- Any `jsonb_array_length` or `jsonb_array_elements_text` on `skills` takes `case when jsonb_typeof(x) = 'array' then x else '[]'::jsonb end`. Postgres doesn't evaluate `AND` conditions in a fixed order: `jsonb_typeof(s) = 'array' and jsonb_array_length(s) > 0` fails with "cannot get array length of a scalar" (verified on Postgres 18).

## Task 1 (hotfix): keep the GIN pending lists empty

**Files:** `packages/triggers/src/ingest/job-store.ts` (the `JobStore` interface and the Drizzle store), `ingest/testing/fake-store.ts`, `packages/triggers/src/ingest/ingestor.ts`, `packages/triggers/src/work/fill-search-terms.ts`, the stubs in `apps/web/lib/jobs-sync-*.test.ts`, their tests, `.claude/rules/jobs-sync.md`.

**Built 2026-12-07 evening, owner-approved.** The ingestor flushes after a batch that wrote or refreshed rows: a last-seen refresh that can't stay on its page (non-HOT) adds title entries too. The store method throws; the ingestor catches and reports, the same pattern as `writeSearchTerms`. The fill flushes after each batch that wrote rows, catches a failure and counts it in `flushFailures`, so pruning still runs. A fill batch is 1,000 rows, about 560 pending pages, about 1.6 s at production's rate. Measured on `perf_test`: a 250-row side-table write took 1,330 ms and left 486 pending pages; the flush merged them in 255 ms, plus 8 ms for the title index's 3 pages after 250 title changes.

- [x] Failing integration test (`job-store.integration.test.ts`; CI's `postgres:18` runs as a superuser):
  - After a sync that inserts new jobs, `select gin_clean_pending_list('job_search_terms_terms_idx')` returns 0. It returns more than 0 before the change.
  - The fill test asserts the same after a fill.
- [x] Failing unit tests:
  - The ingestor calls `flushSearchTermsPending()` once per batch, after the bulk path and after the row-by-row path.
  - A failing flush is reported and fails nothing.
- [x] Implement:
  - New `JobStore.flushSearchTermsPending(): Promise<void>`. It runs `select gin_clean_pending_list('job_search_terms_terms_idx'), gin_clean_pending_list('job_search_terms_skill_keys_idx'), gin_clean_pending_list('jobs_title_search_idx')`. The title index is there because Task 3 depends on it, and every job insert adds to its list.
    - It runs in its own bounded statement (`statement_timeout` 30 s), outside `writeSearchTermsFor`'s retry.
    - A failure is reported by its caller and never retries or repeats a write.
  - The ingestor calls it once per batch, after the bulk or row-by-row writes. The fill calls it once per batch.
  - Locks and cost: the call opens the index with `RowExclusiveLock` and waits only for another cleanup's page lock (another flush, VACUUM or autovacuum), so inserts are not blocked. Production merged 478 pages in 1,345 ms (about 2.8 ms per page), so one 250-row batch (about 140 pages) costs about 0.4 s.
  - Alternative considered and not chosen: `set_config('gin_pending_list_limit', '64', true)` in the upsert's transaction. The insert then cleans the list itself past 64 kB, with no ownership needed. But that cleanup is skipped while another runs, and it covers only the side table's write, not the title index.
- [x] Measure first, on the local copy (`perf_test`): one sync batch of 250 new jobs, before and after, timed from the ingest log's batch timings. Record both numbers.

## Task 2: Shrink the no-side-row fallback

**Built 2026-12-07 evening.** `jobListsSkillKey(key)` is now the key arm only, and `jobListsAnySkill(raws)` is the one fallback. searchJobs' filter moved into an exported `skillsCondition` so the real-SQL test runs it. Measured in the fill integration test on 48,000 jobs: five skills cost 2,424,350 before (v1's shape) against 32,032 (v1) and 38,462 (searchJobs) after. Best for me's fallback filter: 221 → about 210 ms on `perf_test`.

**Files:** `packages/db/src/skill-sql.ts` (new `jobListsAnySkill`, `jobListsSkillKey` unchanged for the key arm), `packages/ai/src/tools/search-jobs.ts`, `apps/web/app/api/v1/jobs/route.ts`, `apps/web/lib/best-for-me.ts` (`skillPointsTable`), tests, the `skill-sql.ts` header comment, the `skillPointsTable` doc, `.claude/rules/web-ui.md`.

- [x] Failing tests:
  - searchJobs and v1, on real SQL (fill integration test), with five skills: the estimated cost (`EXPLAIN (FORMAT JSON)`) stays under 100,000. Today it is about 491,000.
  - A job whose `skills` is `'null'::jsonb` neither errors nor matches.
- [x] Guard tests (pass before and after): the existing fallback cases ("unindexed", "unfilled"), and a job with `skills: []` and no side row never matching.
- [x] Implement:
  - One fallback for all requested skills: `jobs.id in (select j.id from jobs j where jsonb_array_length(<guarded skills>) > 0 and not exists (select 1 from job_search_terms t where t.id = j.id) and exists (select 1 from jsonb_array_elements_text(<guarded skills>) v where lower(btrim(v)) = any(${sql.param(raws)}::text[])))`.
  - searchJobs and v1 call it once beside the per-skill key and text lookups.
  - Best for me's fallback branch gets the same `jsonb_array_length(<guarded>) > 0` filter.
  - Measured on the local copy: five skills cost 38,247 and ran in 42.9 ms, returning the same 9,674 rows as today. The Best for me fallback dropped from 67.8 to 25.3 ms with 4,299 of 48,000 jobs listing skills; production's share decides its gain.

## Task 3: Rank ids first, and match titles through the index

**Built 2026-12-07 evening.** On `perf_test` (median of four warm runs): 214 ms → 137 ms with the title index, → 122 ms with ids first, → 116 ms after review (the inner order uses the output names, so the match is computed once). The title lookup is a left join on `title_hit`, not `id in (…)`: review showed the hashed `in` turns into a per-job rescan once the matches outgrow `work_mem` (at production's 4 MB, about 230,000 matching titles). Deviation: no reference-SQL test was added. The guard is a new integration case (pages of 3 through scored and unscored ties equal one page of 9), plus the other 20 integration cases (ties, scored and unscored, hidden, page 2, `unscoredOnly`, headline, roles, stop-word role) plus a one-off comparison on all 48,000 local jobs: pages 1–3, the last page, totals and `unscoredOnly` were byte-identical to v0.3.10's output.

**Files:** `apps/web/lib/best-for-me.ts`, `apps/web/lib/__tests__/best-for-me.test.ts`, `apps/web/lib/__tests__/best-for-me.integration.test.ts`.

- [x] Failing test: in `best-for-me.test.ts`, the rendered title lookup is `(select "jobs"."id" as id from "jobs" where to_tsvector('english', "jobs"."title") @@ …) title_hit` (`titleHitsTable`). If the expression drifts from `jobs_title_search_idx`, the index is silently skipped.
- [ ] Guard tests (replaced, see the note above):
  - The integration test keeps the v0.3.9 SQL as the reference, and compares its ids, order, `matchScore`, `fitScore` and `fitStale` with the new query.
  - The seed covers ties, scored and unscored jobs, a hidden job, page 2 by offset, and `unscoredOnly`, with both a headline and a target-roles profile, including a stop-word role.
- [x] Implement:
  - The title term becomes `case when title_hit.id is not null then 35 else 0 end`, with `title_hit` left-joined on `jobs.id` (first drafted as `jobs.id in (select …)`; review showed that form rescans per job once the matches outgrow `work_mem`). The headline query keeps `numnode(<query>) > 0`, so a stop-word headline matches nothing.
  - Ranking ids first stays one statement, so both reads share one snapshot while auto-evaluation writes in the background: `select <job columns>, r.* from (<id, fitScore, fitBand, fitFingerprint, matchScore … order by … limit … offset>) r join jobs on jobs.id = r.id order by <r's keys>`, then `withFitStale` as now. The count query stays as it is (11.6 ms locally).
- [x] Measure. Target: about 105 ms on the local copy.

## Task 4: Release and verify in production

- [x] Task 1 shipped alone as the v0.3.10 hotfix (production was slow again by then); Tasks 2–3 shipped together as v0.3.11.
- [x] Production after v0.3.10 (home-cluster, 00:50 UTC 2026-12-08, after 3 syncs): the terms index stayed in the plan, 0 flush failures. Best for me 586 ms, searchJobs rows 345 ms (JIT 289) and count 266 ms (JIT 196).
- [x] Production after v0.3.11 (01:32 UTC, after 3 syncs, fresh SQL from `c4d2e7d`): Best for me 246 ms at cost 67,400 with no JIT (predicted 250–300: met); its count 16 ms. searchJobs rows 119 ms at cost 100,179 with the cheap JIT tier (25.6 ms), count 96 ms (predicted about 60: missed). Every terms lookup a Bitmap Index Scan; `title_hit` a Bitmap Index Scan on `jobs_title_search_idx`. The remaining searchJobs time is the no-side-row fallback (Task 5). Pending pages per index weren't reported: `pgstattuple` isn't installed, and installing it needs the owner.
- [ ] After v0.3.13 (Task 5) and a few syncs: home-cluster re-runs q1–q4 the same way.

## Task 5: Find jobs without a side row first (owner-approved 2026-12-08)

Production on v0.3.11 (home-cluster, 01:32 UTC 2026-12-08): Best for me 246 ms (target met), searchJobs rows 119 ms with the cheap JIT tier (cost 100,179) and count 96 ms, against about 60 ms. About 78 ms of the count is the no-side-row fallback: a Seq Scan on `jobs` checks the skills of every job that lists any (6,032), then an anti join drops them all, because every job has a side row. With v0.3.12 live, the fallback alone took 56.5 ms (7,412 buffers read from disk). Reordered (jobs without a side row first, through an index-only anti join of the two primary keys, then the skill check on those only), it took 21.7 ms with no disk reads, at cost 4,684 against 80,993. Both forms pay heap fetches while autovacuum lags: 6,898 on `jobs_pkey` and 18,374 on `job_search_terms_pkey`, with the last autovacuum at 19:02 UTC the day before.

Chosen over dropping the fallback and filling missing rows at the end of every sync, which changes the skill matching plan's Review Focus 4 and is planned separately (Later).

**Files:** `packages/db/src/skill-sql.ts` (`jobListsAnySkill`), `apps/web/lib/best-for-me.ts` (`skillPointsTable`'s `listed_hits`), `packages/triggers/src/work/fill-search-terms.integration.test.ts`, `apps/web/lib/__tests__/best-for-me.test.ts`, `packages/ai/src/tools/search-jobs.test.ts`, `.claude/rules/web-ui.md`, `.claude/rules/ai-chat.md`.

- [x] Failing test (the fill integration test at 48,000 jobs): `jobListsAnySkill` for five skills costs under 10,000. The guard tests (unfilled, null, empty and scalar skills, two skills with trimming) pass before and after.
- [x] Implement: a `missing` CTE (`select m.id from jobs m where not exists (select 1 from job_search_terms t where t.id = m.id)`), joined to `jobs` for the skill check, behind `jsonb_array_length(...) > 0`. Best for me's `listed_hits` fallback does the same. First built as `materialized`; dropped after measuring (below).
- [x] Measure on `perf_test` (Best for me, searchJobs count) and record it. Then release, and have home-cluster re-run q1–q4.

**Built 2026-12-08.** The cost test failed first (22,616 against the 10,000 bound) and passes after. On `perf_test`, the same runs: the fallback alone 34 ms → 6 ms; Best for me 145–148 ms → 123–128 ms, with pages and totals identical to v0.3.12's output. Review (Opus 5.5 high): same results at 0, 4,800, 24,000 and 48,000 missing side rows and on null, scalar, object and padded skills. It found that dropping the `jsonb_array_length(...) > 0` check made the fallback slower once half the side rows are missing (44–51 ms against 31–33 ms with it), so the check is back in both places, ahead of the skills `exists`. Then, checking the review's open claim, `materialized` turned out to be unneeded and harmful: with no rows missing, the plain CTE gets the same anti-join-first plan (6.7 ms); with half missing, the planner goes back to scanning `jobs` (31–35 ms), where the forced form took 43–47 ms and v0.3.12's form 24 ms. `materialized` is gone. Best for me on `perf_test`: 114 ms median warm (about 146 before Task 5), output identical to v0.3.12. Release and the production re-check are pending.

## Later

- Drop the no-side-row fallback, and fill missing side rows at the end of each sync run instead (schedule the fill; Trommel plan 8 Phase H lists it too). That changes the skill matching plan's Review Focus 4, needs the dev and e2e seed to fill, and rewrites the fallback tests. Its own plan.

## Unresolved questions

- JIT on assay-db: **not needed** (answered by the v0.3.11 numbers). Best for me runs without JIT, and Task 5 brings searchJobs' rows query under `jit_above_cost`, so no settings change is planned. Recheck after v0.3.13; only if a query still JITs is `jit = off` worth proposing.
- More memory for assay-db: **not needed now.** Best for me is within budget at 246 ms, and Task 5 removes the disk reads the fallback caused. What remains is visibility-map staleness between autovacuums (6,898 heap fetches on `jobs_pkey`, 18,374 on `job_search_terms_pkey`, last autovacuum 19:02 UTC the day before). Per-table autovacuum settings would help, but they are a cluster-side change to propose only if v0.3.13's numbers call for it.
- Keep the 300 ms budget: **yes, recommended**; nothing here argues for changing it. searchJobs' own target stays about 60 ms.
