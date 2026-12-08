# Best for Me Speed (v0.3.17) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Finished 2026-12-08 (owner: close; the remaining speed work is tracked in the session handoff, not here). Released as v0.3.17 (`2d3abe9`), live 17:50 UTC. Production: correct, Best for me 337.7 ms EXPLAIN on assay-db-1 against the 300 ms budget (was 361). The measured next step, read-only on the primary: matching location parts as all-the-words (`plainto_tsquery`) instead of a phrase skips GIN's recheck, wall 272 → ~200 ms (two runs); see "Result" under Task 3.

**Goal:** Bring Best for me back under its 300 ms budget on the production primary (361 ms on v0.3.16). The list, the scores and the order stay the same, except where the location term now matches punctuation variants (accepted) and stops the false matches non-ASCII letters cause in production (see "Locale").

**Architecture:** The two costs that grew in v0.3.15 get cheaper. The location term reads a new GIN index through a left join, as the title term already does, instead of running a regex on every job. The "too common to count" skill check counts plain rows first and counts distinct jobs only for skills that pass that first check.

**Tech Stack:** Drizzle SQL in `apps/web/lib/best-for-me.ts`, the `jobs` schema in `packages/db/src/schema/jobs.ts`, the flush list in `packages/triggers/src/ingest/job-store.ts`, Postgres 18, Jest unit and integration tests.

## What production showed (home-cluster, read-only, v0.3.16, 2026-12-08)

The primary, the database users hit, with the owner's profile (5 location parts: the US alias group plus a city and its state code; 84 skills; 6 target roles). The plans are kept on the home-cluster side.

| Part of the query | Time |
| --- | --- |
| Seq scan of `jobs`, hidden and evaluation joins | ~69 ms |
| `skill_points` | ~110 ms, of which the `common` check is ~56 ms and finds no skill |
| Per-row match expression, mostly the location regex | ~150 ms (the regex alone measured 123 ms) |
| Sort and page | ~15 ms |
| **Total** | **361 ms** (cost 64,072, no JIT) |

Ruled out on 2026-12-08: a regex per distinct location string with a hashed `IN` (slower, the distinct alone ~115 ms), and `lower(...) ~` instead of `~*` (~7 ms).

## Measured locally (`perf_v317`, a copy of `perf_test`; production's own q1 SQL, 9 runs, median)

| Variant | Median |
| --- | --- |
| v0.3.16 (baseline) | 135 ms |
| Location through the index | 107 ms |
| `common` with a row-count prefilter | 122 ms |
| **Both** | **94 ms** |

The 20 rows of the baseline and of "both" are identical (same md5; the other two weren't compared). In the "both" plan the location lookup is an 11.5 ms bitmap scan for 15,756 jobs, and the `common` check 14.5 ms.

Location variants alone, over all 48,000 jobs (`sum` identical, 157,560): per-row regex 107 ms, tsvector index 26 ms, word-array (`text[]`) index 54 ms.

Production should save more than the local 41 ms: its location strings are longer and varied (6,596 distinct against 30 here), and its CPU is slower.

## Why this shape

- **Index on an expression, not a new column.** `jobs_location_search_idx` on `to_tsvector('simple', regexp_replace(coalesce(location_city, '') || ' ' || coalesce(location_state, '') || ' ' || coalesce(location_country, ''), '[\x01-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f]+', ' ', 'g'))`: every ASCII character that is not a letter or digit becomes a space (see "Locale" for why not `[^[:alnum:]]`). No sync, fill or backfill code writes anything new, and no rewrite of stored rows is needed. The handoff's earlier option, `location_keys` in `job_search_terms`, needed both.
- **`regexp_replace` to spaces first.** Postgres's text parser reads `Atlanta/Remote` as a file path and `St.Louis` as a host name, so `atlanta` or `louis` would not match, where today's regex matches. Replacing each run of ASCII punctuation and spaces with a space gives the regex's word edges for ASCII text.
- **`||`, not `concat_ws`.** An index expression must be immutable, and `concat_ws` is only stable.
- **Phrase query per location part.** Each part becomes `phraseto_tsquery('simple', <part with the same replacement>)`, and the parts are joined with `|`. A part with no letter or digit is dropped in TypeScript before the query is built (today it matches nothing useful, and `phraseto_tsquery` would log a NOTICE per call).
- **Known difference, accepted (owner, 2026-12-08):** a multi-word part now matches whatever punctuation sits between its words, so "United States" also matches "United-States" and "St Louis" matches "St. Louis". Today's regex needs the exact characters. A phrase can also run across a separator inside one field (a multi-city list such as "Mountain View, California; San Francisco, California" matches "California - San Francisco") or across two fields: `Atlanta GA` now matches `Atlanta, GA, US`, `Remote US` matches `Remote, US` (review, 2026-12-08). Today's regex can do neither; the comment at `best-for-me.ts:231-233` and the web-ui rule say it "never matches across two columns" and change with this task.
- **Locale (decided 2026-12-08, review finding).** Production's database is `datcollate C`, `datctype C`, provider libc (home-cluster, read-only on the primary); the test databases are `en_US.utf8`. Under `C`, `[:alnum:]` is ASCII only, so `[^[:alnum:]]+` would turn `é` or `東京` into spaces, while the text parser itself keeps non-ASCII words whole (checked in a `C` database: `to_tsvector('simple', '東京, JP')` is `'jp':2 '東京':1`). Hence an explicit class, which behaves the same under both locales: ASCII non-alphanumerics plus common non-ASCII spaces and punctuation (`\u00a0\u00ab\u00bb\u00b7\u2000-\u206f\u3000-\u3004\u3008-\u3020\u3030\u303d-\u303f`, added after the release reviews; the CJK range leaves out letters and numerals such as 々 and 〇: under `C` a decoded `&nbsp;` or an en dash would otherwise glue `Atlanta,\u00a0GA` into one word). Re-run with the final class: the same 49 lost / 88 gained under `C`, 0 / 94 under `en_US.utf8`. `semantics.sql` under `C` with production's locations: the `[:alnum:]` version loses 528 job-part pairs; the ASCII version loses 49, and all 49 are false matches today's regex makes in production because `é` counts as a word break there (`AL` matches `Montréal` 40 times, `NE` matches `Rhône`, `MS` matches `Jämsä`), so the change fixes them; it gains 88. Under `en_US.utf8`: 0 lost, 94 gained. Users' saved locations hold 0 non-ASCII parts today. Case folding stays as today: under `C`, `lower` and `~*` fold ASCII only, so `São` doesn't match `SÃO` either way.
- **Checked on production's locations (2026-12-08).** home-cluster exported every distinct city/state/country triple with its job count, read-only from the primary (6,634 rows, 58,095 jobs; `locations.csv` beside the plans). 600 probe parts (the most common city, state and country values, the alias groups, and punctuation cases) compared against every job: today's regex matched 97,388 job-part pairs, the new expression 97,482. **0 pairs** match only today's regex; **94** match only the new one, all of the kinds above (`St Louis`/`St. Louis` 81, an emoji-prefixed part, `California - San Francisco`). Scripts: `docs/superpowers/research/2026-12-08-best-for-me-speed/`.
- **Push checked (2026-12-08), then corrected.** On a copy of `hust_test`, `drizzle-kit push` with the index in the schema created it, and a second push reported "No changes detected". The release review then showed that push matches indexes by name only and never compares the expression, so "No changes detected" proves only that the name exists. Production has no such index yet, so v0.3.17's migrate builds it from the final schema; a later change to the expression must rename the index (rule added to `.claude/rules/database.md`). A local database pushed between `8482dd8` and the final class keeps its older index until `drop index jobs_location_search_idx` and a new push. The timings above used the first `[^[:alnum:]]` form; the class changes only which characters split words, and Task 1 re-measured.
- **`common` prefilter.** A skill's distinct-job count is never above its row count, so `having count(*) > threshold` first is exact. In production no skill passes it, so the distinct count never runs.
- **Pending list.** Each sync insert or non-HOT update adds to the new GIN index's pending list, as with `jobs_title_search_idx`. It joins `SEARCH_GIN_INDEXES`, so the per-batch flush covers it. `fastupdate = off` stays out of the schema (push rebuilds the index on every run).
- **The flush must survive a missing index.** `flushSearchTermsPendingFor` (`job-store.ts:757-762`) casts every name with `::regclass` in one `select`, so if any index is missing, none of the four is flushed. That happens in a rollback (v0.3.16's migrate drops the index while v0.3.17 pods still sync) and on the way up if a pod syncs before migrate finishes. The flush skips names whose `to_regclass(...)` is null.
- **Writers and HOT.** City and state had no index, so an update changing only them was HOT and now isn't; it's rare and the ingestor flushes after it. The work-mode backfill updates `jobs` without flushing, which is already true for the title index; left as is. `CREATE INDEX` took 95 ms on 48,000 rows locally, so push blocks writes for well under a second. The 4-argument `regexp_replace` is immutable.
- **One expression, defined once.** The title term's unit test pins a string, so it would pass if the schema's expression changed. The location expression is one exported builder in `packages/db` used by both the schema and the query, and an integration case asserts the plan uses the index.

## Task 1: Location term through an index

**Files:** `packages/db/src/schema/jobs.ts`, a new exported builder in `packages/db/src/` (for example `locationSearchVector(city, state, country)` in `skill-sql.ts` or its own file), `apps/web/lib/best-for-me.ts` (including the comment at lines 231-233), `packages/triggers/src/ingest/job-store.ts` (`SEARCH_GIN_INDEXES`, `flushSearchTermsPendingFor`), `apps/web/lib/__tests__/best-for-me.test.ts`, `apps/web/lib/__tests__/best-for-me.integration.test.ts`, the pending-list integration tests that list each index, `.claude/rules/web-ui.md` (the Best for me rule), `.claude/rules/jobs-sync.md` (the flush rule).

**Built 2026-12-08.** The builder lives in `packages/db/src/schema/jobs.ts` (`locationSearchVector`, `locationWords`), since the schema can't import `skill-sql.ts`. On `perf_v317` with the rendered query shape (parts from `unnest`, ASCII class; 9 runs, median): 130.5 → 105.6 ms, rows identical to v0.3.16 (md5), `loc_hit` a Bitmap Index Scan on `jobs_location_search_idx`. Push on `hust_test`: created, then "No changes detected". The punctuation case passed before the change too (today's regex matches those); it guards the behaviour. The missing-index case failed only once the name was listed (skills/terms/title left at 1 pending page), then passed with `to_regclass`.

- [x] Failing test (unit, `best-for-me.test.ts`): the rendered query left-joins `loc_hit` built from the shared builder, and the match term is `coalesce(loc_hit.points, 0)`; no `~*` on the location columns remains; a punctuation-only part is not sent.
- [x] Failing integration cases (`best-for-me.integration.test.ts`): `Atlanta/Remote` and `St.Louis, MO` match the parts `Atlanta` and `Louis`; `Austin, TX` does not match `US`; `Atlanta GA` matches `Atlanta, GA, US` (the accepted cross-column match); with `set local enable_seqscan = off`, `explain` of the location lookup names `jobs_location_search_idx`; the existing A4 cases (whole words, US and UK spellings, `Washington D.C.`) still pass.
- [x] Add the shared builder and `index("jobs_location_search_idx").using("gin", <builder>(table.locationCity, table.locationState, table.locationCountry))` to `jobs`.
- [x] Add `locationHitsTable(p)` beside `titleHitsTable`: `(select id, 10 as points from jobs where <builder> @@ <query>) loc_hit`, the query built in SQL from `unnest(${sql.param(parts)}::text[])`, `parts` being `p.locations` without parts that hold no letter or digit. Null when no part is left. Left-join it in `selectBestForMe`; `profileMatchScore` takes its points like `titlePoints`.
- [x] Add `"jobs_location_search_idx"` to `SEARCH_GIN_INDEXES`, and make `flushSearchTermsPendingFor` skip a name whose `to_regclass` is null. Failing integration case first: with one listed index dropped, the others' pending lists are still flushed. Extend the pending-list integration tests to check the new index.
- [x] `pnpm db:push` twice on `hust_test`: the second run reports no changes (prototype already showed this; repeat on the real schema).
- [x] Measure on `perf_v317` with the bench script and the SQL the code renders (logged from the integration run with the owner-shaped profile), not the prototype's literal tsquery; record before and after. The review measured the run-time query at 219 ms against 205 ms literal under load, still a Bitmap Index Scan. Check the 20 rows are identical to v0.3.16's.
- [x] Production semantics check: done on the exported locations under both locales (see "Why this shape" and "Locale").
- [x] Re-run `semantics.sql` (`docs/superpowers/research/2026-12-08-best-for-me-speed/`) against the implementation's own query text, not the prototype's, on `perf_v317` (`en_US.utf8`) and `locale_c` (`C`, as production), each with `prod_loc` loaded: 0 lost pairs under `en_US.utf8`; under `C` only the 49 known false matches.

## Task 2: `common` check counts rows first

**Files:** `apps/web/lib/best-for-me.ts` (`skillPointsTable`), `apps/web/lib/__tests__/best-for-me.integration.test.ts`.

**Built 2026-12-08.** The new case passed on v0.3.16, failed against a row-count-only `common` (mutation check), and passes after. On `perf_v317` (rendered shape, 9 runs, median): baseline 134.8 ms, Task 1 106.0 ms, Tasks 1+2 98.8 ms, rows identical (md5). Locally `common` is ~15 ms; on production's primary it was ~56 ms.

- [x] The case "drops text points for a skill most postings mention, but still counts it where listed" already guards the over-the-limit path. Add one integration case for the path the prefilter could break: a skill whose aliases are each mentioned by the same jobs, so its row count passes the threshold and its distinct-job count does not; it keeps its text points. It passes on v0.3.16 and must still pass after.
- [x] Rewrite `common` as `select skill from text_hits where skill in (select skill from text_hits group by skill having count(*) > <threshold>) group by skill having count(distinct id) > <threshold>`.
- [x] Measure as in Task 1; output identical.

## Task 3: Release v0.3.17

- [x] Release notes name the location change: punctuation variants match, cross-field phrases match, and the non-ASCII false matches (e.g. `AL` in `Montréal`) stop.
- [x] Full verify: lint, check-types, unit tests, the opt-in integration suites (`--runInBand`), full E2E.
- [x] Release review (Opus 5.5 high) of the range: ready, no Critical or Important; minors 1-5 fixed in `55dede3` (minor 1 re-graded Important), `escapeRegex` left unused, then removed in `ab4dbd7` after its own review (no caller; `helpers.ts` back to upstream's text).
- Verified on `55dede3`: lint 0, check-types 0, `pnpm test --runInBand` with all four opt-in integration suites 5,159/5,159, full E2E 194 passed / 2 skipped.
- [x] Owner's yes, push, CI green, signed tag `v0.3.17`, release workflow, digests. A pre-push review (Opus 5.5 high) found 4 minors, fixed in `2d3abe9` (CJK letters kept whole, the `locationWords` test collated "C", text fixes). Pushed 2026-12-08; CI 48119722127 green (unit, lint and build, E2E, docs image); tag `v0.3.17` (signed) on `2d3abe9`; release run 48121412608 green. Images:
  - `assay-web:0.3.17@sha256:c5f2de28450dc0b76c355aeaa50738e5c26bd41c1b8585a20ecd61b1f45fce70`
  - `assay-migrate:0.3.17@sha256:fbcbc21c0d571fe912eb1531672bbdcbecda2e9c007357d2c88e7e61be58793c`
  - `assay-docs:0.3.17@sha256:53694676480c344e2280ec1c64b4f0ab3c62c7390c25bf747e2e527610603026`
- [x] home-cluster deploys; migrate log shows the index created once. Then re-run q1/q2 on the primary after three syncs: Best for me ≤ 300 ms, no JIT, `loc_hit` a Bitmap Index Scan on `jobs_location_search_idx`, flush failures 0.
  - **Result (2026-12-08, home-cluster `8392964f`, live 17:50 UTC; three syncs on Trommel 0.8.0, ok, errors 0):** health on `2d3abe9`; index present with the shipped class; no JIT; `loc_hit` a Bitmap Index Scan. **Best for me EXPLAIN 337.7 ms on assay-db-1 (v0.3.16: 361), over the 300 ms budget.** Wall time (runs 2-6, same node, both releases' SQL): v0.3.16 median 293 ms, v0.3.17 272 ms. Standby 604 ms EXPLAIN; wall 558 → 557. searchJobs 65.7/38.4 ms (unchanged SQL). The release bought about 20 ms, not the ~100 ms the local runs suggested.
  - **Why the gain was small (measured):** the index finds 17,210 rows in 3.8 ms, but the Bitmap Heap Scan rechecks every one (the query holds a phrase, `united <-> states`, which GIN can't confirm) by recomputing the expression: 78 ms, about 4.4 µs a row, against about 0.5 µs a row locally. Where the 338 ms goes now: seq scan and anti join ~55 ms, `skill_points` ~100 ms, `loc_hit` ~81 ms, joins and the top-N sort over 59k rows ~140 ms (includes the hash builds); `jobs` heap 102 MB against 128 MB `shared_buffers`, ~6,010 blocks read from the OS cache per run.
  - **Next (not yet planned):** read-only variants on the primary requested from home-cluster (AND instead of phrase, so no recheck; the query without `loc_hit`; without `skill_points`; buffer sizes). Lesson: time a candidate fix read-only on the primary before releasing it; local timings don't carry over in proportion.

## Rollback

Deploy v0.3.16's images, web pods first, then migrate: its push drops `jobs_location_search_idx` (an index drop, no data). Nothing else changed in the schema. While a v0.3.17 pod still syncs after the drop, its flush skips the missing index (Task 1) instead of failing all four. Checked 2026-12-08: v0.3.16's schema, pushed without `--force` and with stdin closed onto a copy of the v0.3.17 test database, dropped the index with no prompt.

## Unresolved questions

1. ~~Accept punctuation variants?~~ Owner: yes (2026-12-08).
2. Cap synonym probes in `skill_points` (the handoff's option b)? Recommended: no, not unless production stays over budget after this release.
3. db pod memory 512Mi → 1Gi with `shared_buffers` 256 MB (option c)? Recommended: hold; decide on the post-release numbers.
