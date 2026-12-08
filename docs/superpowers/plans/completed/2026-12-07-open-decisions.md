# Open Decisions Follow-Through Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Finished 2026-12-08. Every task is built and released (v0.3.14 to v0.3.18) except D3, which waits on the repository secret `ANTHROPIC_API_KEY` (G4) and a paid run. G5 ran in production (4,649 rows deleted). G14 is decided and its tool released in v0.3.18; it runs after G13's switch to drop mode. G3 was removed. D3, G4, G7, G11, G12, G13, G14's run and G15 are tracked in the session handoff (owner, 2026-12-08). Dates are EST, times UTC.

**Releases:**
- **v0.3.14** (2026-12-08, tag on `a2f83b6`): A1, A2, A3, B3, D1, D2, plus a release-review fix (the evaluate route checks the free limit before the automatic one) and two E2E commits (`scripts/e2e-local.sh`; the Profile page flows retry after a 429). CI 47993605415, release run 47994601521. Images: `assay-web:0.3.14@sha256:27bdfa54b258bae30e17fdcffc89b903cf729fa62179961029cc79b2c11039b7`, `assay-migrate:0.3.14@sha256:4854462666964871022dfc1c97a590ad435e2fcb6d5addcd81d17bd1ee9d65e4`, `assay-docs:0.3.14@sha256:024c5d64a34e29a8403d9b2c6cce542968cc3b72cfa74928adba5d15a0ccfc44`. Deployed about 05:37 UTC: health on `a2f83b6`, migrate "No changes detected", no restarts; 0 of 51,615 jobs are expired, so Best for me lost none. The signed-in page check stays deferred with the other browser checks.
- **v0.3.15** (2026-12-08, tag on `bed8310`): A4, A5, B1, B2, B4, B5, and EMR and RAG added to `TEXT_UNSAFE_KEYS` (owner). CI 48094801643, release run 48097941277. Images: `assay-web:0.3.15@sha256:f55720c3c04993a175d71911d7982493f0eb1de7cfbb33d69c74e41e70d3b8b0`, `assay-migrate:0.3.15@sha256:49355b4e26c0e13be8848a3fd5c28457a0aabaa708793beb0fdc7c98faf377a2`, `assay-docs:0.3.15@sha256:fa6efbaf05ff760e6ce4e633d168a2cd2aa97af7510f09be692bf1f2dd3cd060`. Deployed 15:57 UTC (health on `bed8310`, migrate "No changes detected", no restarts). Its EXPLAIN on the standby: Best for me 650 ms (cost 83,899, no JIT), over the 300 ms budget; the measured causes are A4's per-row location regex, B1's larger skill probes and a seq scan outside `shared_buffers`. Fix planned as v0.3.17.
- **v0.3.16** (2026-12-08, tag on `0c885ad`): C1, C2, A6, C3, C5, C6, C7, C8, E2, E5, plus release-review and final-audit fixes (badge on /jobs and favorites, decoded country names, the coordinate backfill flushes the GIN pending lists and skips rows whose location changed, docs). Local checks on `0c885ad`: lint, types, 5,054 unit tests, opt-in integration 3,234, full E2E 194 passed / 2 skipped. CI 48098027636, release run 48099610020. Images: `assay-web:0.3.16@sha256:ccbc0b4763d6806e3223c1d87840d9e373ad93227aeec282c5c77359de62d39b`, `assay-migrate:0.3.16@sha256:4ab5b3fb068564ef43a28ca15a0a36d978d5722404f35c860dfa534352393ced`, `assay-docs:0.3.16@sha256:cb0a906753f7a3abeb2af91fd8e9a8ad6c056250df181e68434455475c8373d3`. Dependabot: seven alerts closed by E2; #222 (glob 7.2.3, Jest coverage only) dismissed as tolerable risk with the owner's yes. Deployed 16:09 UTC (health on `0c885ad`, migrate "No changes detected", gazetteer in the image, web pod 232Mi of 1Gi after the first sync). First sync: no Google call, `completeReceived=203 completeKeptOut=5 outOfCountry=0`; 132 of 154 new rows got coordinates. G10: `written` 80, 0 flush failures, React-Native-only rows 79 → 1. G8: `updated` 44,239, `cleared` 1,835, 0 flush failures, rerun 0/0; rows with coordinates 29,935 → 44,496 (the gazetteer placed rows Google never had). Best for me on the primary the app reads: **361 ms** (cost 64,072, no JIT), count 33 ms; searchJobs 69 / 32 ms. Over budget by about 60 ms; the location regex is about 120 ms of it. Fix: v0.3.17. No row is unseen for 14 days yet (recheck about 2026-12-20). Also live: `regional` dropped from the sync's site categories (R23(a), 14:53 UTC) and the fill-search-terms CronJob (C3 Step 6).
- **v0.3.18** (2026-12-08, tag on `9f2bf7b`): C4, E1, E3, E4, the G14 purge route (`POST /api/cron/purge-out-of-country`), Adzuna attribution links, `naukri` dropped from `SiteEnum`, and two release-review fix rounds. Verified: lint, types, 5,216 tests with every opt-in suite, E2E 194/2; CI 48137458710, release run 48138841413. Images: `assay-web:0.3.18@sha256:3e33d90a9198985b0bb9e9603b1a5ff6d78d3234b19d2d0134387b5f6f348056`, `assay-migrate:0.3.18@sha256:795ec23df36676531083afc894703dc9d1b98c0f5b78f949ad6b5bef2d2d47e8`, `assay-docs:0.3.18@sha256:ecf5d5df91ff60cf4e6ec06d399b52516b80b93b2c545cdecd982d30fbe10a12`. Deploy requested 2026-12-08.

**Goal:** Close the open items left after v0.3.13 (the assay session handoff's items 3–15, all listed in Decisions) by building the decisions below, each proven by its own failing-then-passing test.

**Architecture:** Five tracks (A Best for me, B skills, C job data and sync, D AI ops, E hygiene), independent in logic. Every task is one commit made directly on `develop` (no track branches), one task at a time in the landing order under the dependency table: several tasks share `docs/upstream-review/deviations.md`, the rules files, `match-profile.ts`, the utils index and `apps/web/next.config.ts` (C5, E2), and C2 edits select lists that Tracks A and B also edit. Decisions are numbered R1–R21 so they don't clash with task ids. Production checks and owner-only steps are gates (G1–G11), not tasks.

**Tech Stack:** Next.js 16 / React 19.2 (`apps/web`), Drizzle on Postgres 18 (`packages/db`), Trigger.dev and k8s CronJobs (`packages/triggers`, home-cluster), AI SDK v6 (`packages/ai`), Jest 30, Playwright, pnpm 10.

**Spec:** this file's "Decisions" section. Research behind each decision, with file:line evidence, is in `docs/superpowers/research/2026-12-08-open-decisions/`: `best-for-me.md`, `skill-synonyms.md`, `job-data.md`, `ops.md`, `eval-set.md`, `geocoding-terms.md`, `later-items.md`, `deferred-chores.md`, plus `prod-checks.sql.md` (read-only production queries sent to home-cluster). Production results stay local in `private/research-2026-12-08/prod-results.md` until summarized here.

## Decisions (owner-approved 2026-12-07: "proceed with the recommendations as our decisions")

Owner calls made directly:
- **Expired jobs in Best for me: no.** Expired means `liveness = 'expired'` or `expires_at < now`, the rule `computeFreshness` already uses. Already-evaluated expired jobs drop out too; their `evaluations` rows stay.
- **Signed-in browser checks:** deferred. Not in this plan.
- **List jobs no sync has seen for 14 days after live ones in Best for me: yes** (2026-12-07, after G1 check 7), task A6.
- **Ever Jobs' liveness signal: keep it off** (2026-12-08, after research). Trommel measured that it would probe bdjobs about 9,000 times a day and none of the sites that matter; Trommel proposes an `expiresAt` field after 0.7.0 instead.
- **Remaining decisions (R14–R21): take the research recommendations** (2026-12-08, second round), including approval of gates G8, G9 and G10.
- **Still needs the owner's yes at run time:** each push and tag (G6), G5's delete, D3 Step 4's paid run, E2 Step 3's alert dismissal. **Approved, run without asking again:** G8, G9, G10, the C3 CronJob request (R6(a)), and the C1 and C3 messages to other sessions.

Taken from the research:

| Decision | Item | What we do |
| --- | --- | --- |
| R1 | Skill synonyms (handoff item 3) | Hand-written equivalence groups applied at lookup time in `skillAliases`. No taxonomy; synonyms need no `job_search_terms` rebuild (B5's rewrite is for R18). `COMPOUND_SKILLS` stops evaluations, cover letters and interview prep (`jobSkillMatches`) counting `React` for a listed `React Native` or `Snowflake` for `Snowflake Schema`; search and Best for me still match those through the search terms until B5 (R18). `TEXT_UNSAFE_KEYS = {net, node, rest, glue, athena, word}` never match prose; the owner added `emr` (medical records) and `rag` (red/amber/green status) on 2026-12-08. `spark` keeps matching prose, as it does today. `.NET` group is `[".NET", "dotnet"]`; `.NET Core`, `.NET Framework` and `ASP.NET` stay covered by the word-subset rule for listed skills, and `.NET` gets them as one-way aliases (an ASP.NET user does not match every `.NET` job). OAuth group is `["OAuth", "OAuth2", "OAuth 2.0"]` (OAuth 1 is obsolete). React vs "React Native" in prose and in search terms is fixed separately by B5 (R18). Search, the v1 API and alerts look up all alias keys in one `skill_keys &&` probe, so the query doesn't grow with the alias count. |
| R2 | Best for me minors (item 10) | Fix all six. Token order: peek both limits, consume `min`. Skip jobs whose evaluation failed today. Credits check deferred until payments are on. One reload contract fixes the Load more race, the late `isScored` and the 15 s toasts; a failed background reload ends the run, no toast. Refs-in-render fixed in the two Best for me files only; the repo-wide react-hooks v7 bump is task E5 (R16). Location: whole-word match with US and UK aliases only. Headline title: partial credit by share of words; target roles stay all-words. |
| R3 | Escaped titles (item 6) | Decode entities at ingest in Assay for title, company, industry, department, team and location parts. Never descriptions (Markdown decodes them on render). Trommel decodes in `normalizeJobPost` as its own spec (sent to the Trommel session). No SQL `replace()` backfill; rows seen again fix themselves. |
| R4 | Industry (item 7) | No action. Only Jobicy and BDJobs still supply it and nothing ranks on it. |
| R5 | Work mode coverage (item 8) | No Assay code. Delete refused-source rows (G5), take Trommel 0.7.0, then re-measure with prod check 4. Per-plugin Trommel mappings only where that query shows volume. |
| R6 | Phase H items | (a) Schedule the fill daily. (b) Badge rows unseen for 14 days as "Not seen recently"; never hide them, and list them after live ones in Best for me (task A6, owner decision after G1 check 7). One-off delete of refused-source rows: LinkedIn and the six small feeds after G5, BuiltIn only after Trommel 0.7.0 deploys. (c) SmartRecruiters robots lines: docs only. (d) Pin `BASE_INPUT`'s keys with a test. (e) Evaluation's "description mentions" line reads the full description; the prompt slice is raised to 6,000 by R17 (B4). Job alerts match listed skills only, normalized and with synonyms, not description mentions. |
| R7 | Langfuse prompt (item 4) | Do not publish the prompt. Fetch it only when `LANGFUSE_PROMPTS_ENABLED=true` (off by default). When on, remember a failed fetch for 5 minutes. Fix three onboarding bullets in `prompts.ts`. |
| R8 | Live eval set (item 12) | 12 synthetic runs (10 cases, two paired) against a real model, opt-in Jest file, manual `workflow_dispatch` workflow on Sonnet 5.5 with the `ANTHROPIC_API_KEY` secret. A case passes when 2 of 3 reps pass. No schedule, no baseline file, no LLM judge in v1. |
| R9 | Geocoding (item 13) | The handoff's "stays off until restart" was wrong: the block lasts 1 h and renews while the quota stays exhausted (G2 confirmed). Superseded by R14: the sync stops calling Google, so no pause logic is needed. |
| R10 | `apps/mobile/README.md` (item 13) | Retitle to "Assay Mobile App (placeholder)"; extend the README row in `deviations.md`. |
| R11 | E2E ids (item 9) | Look the seeded ids up in `auth.setup.ts` and share them; add a CI-only `TRUNCATE jobs RESTART IDENTITY CASCADE` step before `db:seed`. Never in `seed.ts`. |
| R12 | Dependabot (item 15) | Scoped pnpm overrides for glob, minimatch, esbuild and docs' cross-spawn. Dismiss the glob 7 path under test-exclude 6 as dev-only if `babel-plugin-istanbul` 8 doesn't clear it. `@sentry/nextjs` 11 replaces the Sentry glob override (R15, in E2). |
| R13 | Upstream review (item 14) | First logged review: skip `86791a0`, skip/adapt `234198c` per file, advance the watermark to `e293986`. Point the fork at upstream's new name `ever-co/hust`. |
| R14 | Google's 30-day coordinate limit | Stop geocoding with Google in the sync: look cities up in a bundled GeoNames file (CC BY 4.0, permanent storage allowed, no API, no cost). Google Maps keeps drawing the maps, which its terms allow for coordinates from another source. Today Assay stores and reuses coordinates longer than §6.3.1 allows and `/api/v1/jobs` hands them to API clients. Delete the unused `/api/geocode` route. Backfill replaces the stored Google coordinates (G8). Supersedes R9's code change: task C5 is now the gazetteer. Research: `geocoding-terms.md`. |
| R15 | `@sentry/nextjs` 11 | Do it now, inside E2, instead of the `@sentry/bundler-plugins>glob` override. Sentry is built in but never started, so the upgrade's runtime changes act on nothing. The OpenTelemetry `sdk-node` bump it allows stays separate. Research: `deferred-chores.md` §1. |
| R16 | react-hooks lint v7 | A chore (task E5) after A3: fix `refs`, `static-components`, `immutability` and `void-use-memo` (one is a real listener leak); turn `set-state-in-effect` off (29 findings in 27 untested pages) until the signed-in browser checks return, a bug traces to it, or someone trials the React Compiler. Warn-level isn't possible: lint runs with `--max-warnings 0`. |
| R17 | Evaluation's 3,000-character slice | Raise it to 6,000 (task B4). Check 10: 41% of recent descriptions run past 3,000 (trigger 25%), 17% past 6,000. The cut also hides deal-breakers stated after character 3,000. Cost about +7% per call (not 20,000: about +39%, for mostly boilerplate). |
| R18 | React vs "React Native" in search terms | Build it (task B5) with an in-place, resumable rewrite of the terms (G10), never TRUNCATE. Check 11: 80 of 1,333 "react" jobs (6%) mention it only as "React Native" (trigger 5%). |
| R19 | Drop the no-side-row fallback (ranking-speed "Later") | Keep it. It costs about 20–25 ms in each of three queries that are within budget, and it is the only safety net when a side-row write fails (logged, never retried) and for dev and E2E seeds, which write no side rows. Reopen if after v0.3.15 Best for me exceeds 250 ms or searchJobs rows 80 ms while the fallback is still about 20 ms of it, or if C3's fill logs `written > 0` on several days. The spec for then is in `later-items.md` §1. |
| R20 | Autovacuum on `job_search_terms` and `jobs` | Per-table settings, set once in production as an `ALTER TABLE` (G9, approved), recorded in `.claude/rules/database.md`. Drizzle can't declare them and `drizzle-kit push` leaves them alone (verified on Postgres 18.7), so deploys keep them. Not at boot: that lock would block a running vacuum on every pod start. Research: `later-items.md` §2. |
| R21 | A complete description taking over an incomplete owner (description-guard "Later") | Wait for data. Task C6 counts the complete texts a merge keeps out. One week after both Trommel 0.7.0 and C6 are live (G11), build the takeover rule if the count reaches 1% of complete texts from the four sources or 200 jobs a week; otherwise close it. |
| R22 | Keep a stored `expires_at` when a sync sends none (Trommel Q-160) | **Owner: keep it, measure later (2026-12-08).** Dice carries an expiry only on jobs whose page it read (25 new a scrape, cached 7 days in memory), so under the current rule its column would flip between a date and null, rewriting the row and side row each time and making Best for me and the "Expired" badge come and go. A missing value means "unknown" (Google JobPosting: leave `validThrough` out when you do not know). Task C7; Trommel sends Dice's expiry after C7 is live; gate G12 measures whether a sighting after the date should clear it. Research: `expires-at-retention.md`. |
| R23 | Non-US jobs (40% of the 56,719 jobs seen in 30 days; production read 2026-12-08) | **Owner, 2026-12-08:** (a) stop syncing Trommel's `regional` category (25 country boards, 69% of non-US rows), a config change applied by home-cluster; (b) a setting that **drops at sync** jobs whose known countries are all outside an allowed list, task C8, off by default (standalone and upstream behaviour), enabled in production only after G13; (c) Trommel sends every country a Himalayas job is open to in `locations[]`, which C8 reads. Jobs with no recognised country are kept (18,653 rows name none, mostly LinkedIn, Built In, Wellfound, Freelancer.com). Rows already stored are a separate decision (G14). |
| R24 | Non-US boards outside `regional` (government and remote categories) | **Owner, 2026-12-08: wait for Trommel 0.9.0, then switch.** Of nine non-US-only boards Assay's categories still reach (canadajobbank, arbeitnow, arbeitsagentur, navjobs, francetravail, jobtechdev, jobsacuk, reed, landingjobs), only canadajobbank (1,156 rows in 30 days, all CA) and arbeitnow (1,085, 241 non-US, 844 no country) return jobs today; the rest lack a key, fail or are refused by robots.txt. Trommel's existing `EVER_JOBS_DISABLED_SOURCES` was not applied. Trommel 0.9.0 (its plan 10) tags every board with its markets, and `EVER_JOBS_MARKETS=US` on the Trommel deployment drops boards outside the US (gate G15). No Assay change: Assay ignores per-source details. UNDP and global boards stay, sorted per job by C8. |

## Gates (not code; each blocks only the tasks named)

- [x] **G1 Production read-only checks** (home-cluster, standby, 2026-12-08 03:02 UTC, v0.3.13 live; full output stays local in `private/research-2026-12-08/prod-results.md`). Blocks: A1's expectation (check 7), A4's alias list (check 8), B1's frozen list (check 9), C1's backfill question (checks 1, 2), C3's urgency (check 6), C2's threshold (check 4), G5 (check 5).
  **Results and what each changes:**
  - Checks 1–2 (entities): 21 sites. Titles: jobindex 228 of 401 (Danish letters as hex references: `&#xF8;` 146, `&#xE6;` 97, `&#xE5;` 65), devopsjobs 46, remotefirstjobs 41, builtin 20, weworkremotely 17; `&amp;` 225 overall, `&#038;` 21. Company names: dice 24, jobicy 18. Double-escaped titles: 4. Escaped tags in descriptions: 0. C1 proceeds as planned, with the hex test cases added; C1 Step 7 (backfill) is not needed.
  - Check 3 (industry): only jobicy (all rows) and bdjobs (60 of 1,708). R4 confirmed.
  - Check 4 (work mode, last 30 days): largest "not stated" counts are dice 3,516 of 3,738 (with full descriptions), linkedin 3,309 (no descriptions), bdjobs 1,595, internshala 1,161, germantechjobs 738, jobsbylevel 731, simplifyjobs 689. `unseen_14d` is 0 for every site, because the oldest last-write is about two days old. C2's gate passes, but its threshold stays untested until rows age; the refused LinkedIn rows turn "Not seen recently" around 2026-12-20, which is the badge's purpose. Dice's count is what Trommel 0.7.0's Spec 10018 should move (G7).
  - Check 5 (unseen 14 days): 0 rows. G5 can't use this selector; see G5.
  - Check 6 (jobs without a side row): 0. C3 stays, as a cheap guard rather than a fix.
  - Check 7 (expiry): 50,187 jobs, 0 with `expires_at`, 0 with `liveness = 'expired'`. A1 removes nothing today; build it anyway (correct as soon as the data arrives, and it stops paid evaluations of dead postings). This raises both owner questions under Unresolved questions.
  - Check 8 (countries): "United States" 10,518, "US" 2,266, "United Kingdom" 772; no "USA" or "UK" in the top 40; case variants ("INDIA"/"India") are handled by `~*`. A4's two groups stand unchanged.
  - Check 9 (listed skills, top 300): case variants dominate (python 789 / Python 435), and keys already merge them. Starter groups confirmed in production: AWS, Kubernetes, JavaScript, TypeScript, React, Node.js (`node-js` 46), Go (`golang` 37), AI (`Artificial intelligence` 106, `AI` 66), ML, LLMs, CI/CD, REST (`REST API` 35), GCP, PostgreSQL, Kafka, Spark, MongoDB, .NET, GenAI (`generative-ai` 26). `react-native` (26) confirms the compound. B1 also adds these groups, each seen at least 5 times: `["Excel", "MS Excel", "Microsoft Excel"]` (`MS-Excel` 316, `excel` 81, `MS Excel` 28), `["Word", "MS Word", "Microsoft Word"]` (`MS-Word` 60), `["PowerPoint", "MS PowerPoint", "Microsoft PowerPoint"]` (`MS-PowerPoint` 35), `["MS Office", "Microsoft Office"]` (`MS-Office` 166). `Word` is a common English word, so `word` joins `TEXT_UNSAFE_KEYS`.
  - **Second round** (2026-12-08 04:17 UTC, standby): check 10: 12,008 of 29,299 recent descriptions (41%) run past 3,000 characters and 4,982 (17%) past 6,000; p50 2,245, p90 7,259; dice sends exactly 500 (a snippet cap) (R17). Check 11: 80 of 1,333 jobs whose terms hold `react` mention it only as "React Native" (R18). Check 12: 5,799 location keys, 50,712 rows, 29,357 with coordinates (G8's baseline). Check 13: exported to `private/research-2026-12-08/location-keys.tsv` (C5 Step 1).
- [x] **G2 Geocoder log check** (same request): does "Google answered OVER_QUERY_LIMIT" repeat about hourly? Yes confirms R9's diagnosis; no means find the other cause before C5. **Result (home-cluster, 2026-12-08 02:40 UTC, 30-day log store):** 42 refusals in 48 hours, every 71–79 minutes within a pod, plus the first geocoding sync after each restart. R9's diagnosis confirmed; R14 then replaced the pause with the gazetteer (C5).
- **G3:** removed from the plan by the owner, 2026-12-08 (moot: the sync has made no Google calls since v0.3.16).
- [x] **G4 Owner: add repo secret `ANTHROPIC_API_KEY`** to `jrmatherly/Assay`. Blocks only running D3's workflow, not merging it. **Tracked in the session handoff (owner, 2026-12-08); not blocking this plan.**
- [x] **G5 refused-source rows: owner yes 2026-12-08, scope settled with Trommel the same day.** Delete unreferenced rows of `linkedin` (4,323) and the six feeds whose robots.txt refuses Trommel's request URL: vuejobs 246, landingjobs 37, remotive 16, jobspresso 12, undpjobs 9, icrunchdata 6 (326). Keep `builtin` (collected on an allowed path since Trommel 0.7.0; F14's refusal was the old `?search=` URL) and the eight quiet feeds robots.txt allows (opensourcedesignjobs, pythonjobs, golangjobs, railsjobs, hackernews, coroflot, fossjobs, clojurejobs). home-cluster runs it (export, backup time, one transaction); execution tracked in the session handoff.
- [x] **G6 Owner yes per push and per release tag** (standing rule; one yes never covers the next). The owner's go to execute this plan (2026-12-07) covers the local per-task commits. Tag only after `ci.yml` is green on the commit. Standing rule; it outlives the plan.
- [x] **G7 Work-mode re-measure (R5):** a week after Trommel 0.7.0 deploys, home-cluster reruns check 4; per-plugin Trommel mappings are requested only for sites it shows with volume. **Tracked in the session handoff (owner, 2026-12-08); not blocking this plan.**
- [x] **G8 Replace stored Google coordinates (R14). Owner: approved 2026-12-08**, after v0.3.16 deploys and every web pod has restarted on it (a pod's in-memory geocode cache from before C5 would otherwise reapply Google coordinates). Home-cluster runs it, stopping to report if any step fails:
  1. Baseline (read-only, G1 check 12 at 04:17 UTC on 2026-12-08: 5,799 location keys, 50,712 rows, 29,357 with coordinates). Confirm the latest database backup time.
  2. Call `POST /api/cron/backfill-coordinates` with `{}`, then with each returned `result.cursor` until `result.done`, between syncs. One pass overwrites matched rows with GeoNames coordinates and clears unmatched ones, so the map never goes empty. Report the summed `updated` and `cleared`; the cleared jobs leave the map. This is what brings Assay within §6.3.1 and stops `/api/v1/jobs` handing out Google content.
  3. Verify: rerun from `{}` and expect `updated = 0` and `cleared = 0`; the job map still shows markers.
  Production write; reversible only from a backup.
- [x] **G9 Autovacuum settings (R20). Owner: approved 2026-12-08. Applied 2026-12-08 04:32:42 UTC** on the primary as role `app` (no lock wait; `reloptions` confirmed on both tables; recorded in `.claude/rules/database.md`). Baseline at 04:32:45: `jobs` n_dead 1,591, autovacuum_count 11, relallvisible 10,369 of 11,705; `job_search_terms` n_dead 31, autovacuum_count 2 (a default run at 04:20), relallvisible 3,021 of 3,021. Done; its 24 h verification (due about 2026-12-09 04:33 UTC) is tracked in the session handoff, not here. Run any time before the v0.3.15 measurement; the earlier the better, since heap fetches keep growing (18,374 → 19,882 in 80 minutes on 2026-12-08). Baseline is the v0.3.13 measurement (2026-12-08 03:01 UTC: Best for me 203 ms, fallback anti join 20–25 ms, 19,882 heap fetches on `job_search_terms_pkey`). Home-cluster runs, as the table owner: `ALTER TABLE job_search_terms SET (autovacuum_vacuum_scale_factor = 0.005, autovacuum_vacuum_threshold = 150, autovacuum_vacuum_insert_scale_factor = 0.01, log_autovacuum_min_duration = 0);` and `ALTER TABLE jobs SET (autovacuum_vacuum_scale_factor = 0.01, autovacuum_vacuum_threshold = 200, autovacuum_vacuum_insert_scale_factor = 0.01, log_autovacuum_min_duration = 0);`. Verify (read-only): `reloptions` set; after 24 h about 10 autovacuums on each table and `relallvisible / relpages` ≥ 0.95 on `job_search_terms`; q1–q4 heap fetches on `job_search_terms_pkey` in the low thousands. After a week, `RESET (log_autovacuum_min_duration)`. A settings change, fully reversible with `ALTER TABLE … RESET (…)`; deploys and `drizzle-kit push` leave it in place. If the autovacuum log shows runs costing too much, raise `job_search_terms`' threshold to 400 (about every 3 h). A docs commit adds the values to `.claude/rules/database.md` (storage parameters live in production only; `drizzle-kit push` ignores them).
- [x] **G10 Rewrite every job's search terms (R18). Owner: approved 2026-12-08 with R18**, after the release with B5 deploys, in the gaps between keyword runs (or with the keyword CronJob paused). Home-cluster calls `POST /api/cron/fill-search-terms` with `{ "mode": "rewrite" }`, then again with each returned `result.cursor` until `result.done` (each call runs batches until its time budget; only rows whose terms change are written). Derived data only: rerunning the rewrite restores it. Verify (read-only): check 11 rerun shows `react_native_only` near 0; q1–q4 timings within 10% of before.
- [x] **G11 Description takeover decision (R21):** once both C6 (v0.3.16) and Trommel 0.7.0 are live, home-cluster sums over one full week `completeKeptOut` and `completeReceived` from the keyword and full run summaries. Build the takeover rule (spec: `later-items.md` §3) if kept-out is at least 1% of received or 200 a week; otherwise close it. Trommel 0.7.0 was released 2026-12-08 and deploys before v0.3.16, so measure the first full week after both C6 (v0.3.16) and 0.7.0 are live; 0.7.0's first week before C6 is lost, which is acceptable. **Tracked in the session handoff (owner, 2026-12-08); not blocking this plan.**

- [x] **G12 Stale Dice expiries (R22):** one week after Trommel sends Dice's `expiresAt` on top of a live C7, read-only: Dice rows with `expires_at < now()` and `updated_at > now() - interval '8 days'`, against Dice rows with any expiry. If above about 2% or 50 rows, plan the rule that a sync still listing a job after its stored expiry clears it (`expires-at-retention.md`, option A+); otherwise close it. Keep `JOBS_CLEANUP_MODE` unset until G12 closes. **Tracked in the session handoff (owner, 2026-12-08); not blocking this plan.**
- [x] **G13 Enable the country filter (R23):** after C8 is live and Trommel has shipped both the Himalayas `locations[]` change and the fix to its shared `parseLocationList`, which today keeps only the first of several country-only entries ("US or Canada" can arrive as Canada; it affects Lever's ~181 boards, reliefweb, usajobs, simplyhired and others; Trommel survey 2026-12-08). Then home-cluster sets `JOBS_SYNC_COUNTRIES=US` (dry-run by default) and, after a week, reports `outOfCountry` per site and the logged samples. If the samples hold no US-eligible jobs, set `JOBS_SYNC_COUNTRIES_MODE=drop`; otherwise report the sites to the owner. Rollback: unset both. **Tracked in the session handoff (owner, 2026-12-08); not blocking this plan.**
- [x] **G14 Jobs already stored outside the allowed countries (R23): owner decided 2026-12-08: delete them.** About 22,600 rows. Tool: `POST /api/cron/purge-out-of-country` (`d8ed1f1`, `2c793e1`), dry-run by default, the C8 classifier on each row's `raw_data`, the cleanup's reference guard, `himalayas` always kept and rows whose location text names the US kept (Trommel: before 0.9.0 its parser kept only the first country). Ships in v0.3.18; home-cluster runs dry-run then delete. Execution tracked in the session handoff.
- [x] **G15 Market filter (R24): owner approved 2026-12-08.** When Trommel 0.9.0 with board market tags is deployed, home-cluster sets `EVER_JOBS_MARKETS=US` on trommel-api, restarts it and flushes Trommel's search cache. Verify: the next keyword run's Trommel log lists no canadajobbank or arbeitnow scraper, and Assay rows written after it include neither site. Rollback: unset it and restart. **Tracked in the session handoff (owner, 2026-12-08); not blocking this plan.**

## Global Constraints

- pnpm only. Tests: `pnpm test <flags> <path>`, never `pnpm test -- …` (pnpm 10 passes the `--` on and jest then reads every later flag as a path pattern). Opt-in integration suites need their env var (`BEST_FOR_ME_IT_DATABASE_URL`, `JOBS_SYNC_IT_DATABASE_URL`, ...) and `pnpm test --runInBand <path>`. Local Postgres: container `assay-it-pg`, port 55450.
- Read the matching `.claude/rules/*.md` file before touching an area (table in `AGENTS.md`), and update its bullet when a task changes a rule it states.
- Best for me stays within 250–300 ms. The timing harness is not in the repo; recreate it for each measurement and delete it before committing: a Jest file under `apps/web/lib/__tests__/` that mocks `postgres` as `best-for-me.integration.test.ts` does, calls `selectBestForMe("perf-user", { limit: 20, offset: 0 })` six times against `DATABASE_URL=<perf_test url>`, reports the median of the warm runs, and runs with `--forceExit`. Measure before and after A1, A4, A5, A6 and B1.
- Every INSERT into `jobs` still goes through `withBoundedJobsInsert`.
- No production writes, settings changes, VACUUM or `gin_clean_pending_list` without the owner.
- `next dev` writes `apps/web/AGENTS.md`; delete it before committing.
- A new standing difference from upstream gets a row in `docs/upstream-review/deviations.md`.
- Before each commit: `/simplify`, then `/code-review` on the commit's diff (j-mode). Signed annotated tags: `git tag -s vX.Y.Z <sha> -m "vX.Y.Z: …"`.
- Public repo: no LAN addresses, secrets, private infrastructure names or `/Users/...` paths in tracked files or commit messages.

## Review Focus

1. **A synonym member that is a common English word** ("rest of the team", "glue code", "node"). Expect: no prose match. Test in B1 (`skill-terms.test.ts` "a text-unsafe alias never matches prose").
2. **A user who lists both `Postgres` and `PostgreSQL`.** Expect: one skill, scored once. Test in B1 (`match-profile.test.ts`).
3. **A job whose `expires_at` equals the `now` passed in, or is in the future, or whose `liveness` is `uncertain`.** Expect: kept. Test in A1.
4. **A title that is double-escaped (`&amp;amp;`) or holds an unknown entity (`&foo;`).** Expect: `&` for the first, untouched for the second. Test in C1.
5. **A location preference that is a substring of a city ("US" in "Austin"), or ends in punctuation ("Washington D.C.").** Expect: no points for the first; "USA", "United States" and "Washington D.C." score. Test in A4.
6. **A location whose state code is also a country code** ("Wilmington, DE" or "Austin, CA" with no country; "Berlin" with country "DE"). Expect: a code in the state position is read as a state; "Berlin, DE" as country is Germany. Test in C5 (`gazetteer.test.ts`).

## Dependency graph and landing order

Land in this order, one commit per task on `develop` (it respects every "Depends on" entry and keeps each release a contiguous run of commits, so each tag sits on a commit with CI green): **v0.3.14** A1, A2, A3, B3, D1, D2 → release → **v0.3.15** A4, A5, B1, B2, B4, B5 → release, G9 before its measurement, G10 → **v0.3.16** C1, C2, A6, C3, C5, C6, C7, C8, E2, E5 → release, G8. The no-release tasks (C4, D3 after B4, E1, E3, E4) may land between releases and ride in the next tag. The table below lists dependencies, not order.

| Task | Depends on | Files it may touch |
| --- | --- | --- |
| A1 expired jobs | — (G1 check 7 informs, does not block) | `packages/db/src/skill-sql.ts`, `packages/db/src/index.ts`, `apps/web/lib/best-for-me.ts`, its integration test, `.claude/rules/web-ui.md`, `deviations.md` |
| A2 token order and failed-today skip | — | evaluate route, `packages/ai/src/rate-limit.ts`, `apps/web/lib/best-for-me.ts` (`excludeIds`), route test, `.claude/rules/ai-chat.md` |
| A3 reload contract | — | `apps/web/app/(dashboard)/jobs/page.tsx`, `apps/web/lib/auto-evaluate.ts`, `apps/web/hooks/use-auto-evaluate.ts`, `apps/web/lib/job-list.ts`, `auto-evaluate.test.ts`, `.claude/rules/web-ui.md` |
| A4 location whole-word | G1 check 8 (done) | `apps/web/lib/best-for-me.ts`, `apps/web/lib/match-profile.ts`, `packages/db/src/helpers.ts`, tests, `.claude/rules/web-ui.md` |
| A5 headline partial credit | A4 (same function) | `apps/web/lib/best-for-me.ts`, tests, `.claude/rules/web-ui.md`, `deviations.md` |
| A6 unseen jobs last | C2 | `apps/web/lib/best-for-me.ts`, its integration test, `.claude/rules/web-ui.md`, `deviations.md` |
| B1 synonyms | G1 check 9 (done) | `packages/utils/src/skill-synonyms.ts` (new), `skill-terms.ts`, `packages/utils/src/index.ts`, `packages/db/src/skill-sql.ts`, `packages/ai/src/tools/search-jobs.ts`, `apps/web/app/api/v1/jobs/route.ts`, tests, rules, `deviations.md` |
| B4 evaluation slice 6,000 | B3 | `packages/ai/src/tools/evaluate-job.ts`, two evaluate tests, `.claude/rules/ai-chat.md` |
| B5 compound terms + rewrite | B1 | `packages/utils/src/skill-terms.ts`, `packages/triggers/src/work/fill-search-terms.ts`, the fill route, tests, two rules files |
| B2 alert skills | B1 | `packages/triggers/src/work/job-alerts.ts`, its test, `fill-search-terms.integration.test.ts` |
| B3 overlap line full text | — | `packages/ai/src/tools/evaluate-job.ts`, `evaluate-job-skills.test.ts` |
| C1 entity decode | — | `packages/utils/src/html-entities.ts` (new), `packages/triggers/src/map-job.ts`, tests |
| C2 unseen badge | A5, B1 (shared select lists), G1 check 4 (done) | `apps/web/lib/freshness.ts`, `apply-caution.ts`, `job-card.tsx`, `apps/web/app/api/v1/jobs/route.ts`, `apps/web/lib/best-for-me.ts`, `packages/ai/src/tools/search-jobs.ts`, tests |
| C3 scheduled fill | B5 (same route) | `packages/triggers/src/cron-endpoints.ts`, `packages/triggers/src/fill-search-terms.ts` (new), `index.ts`, the fill route's comment, `tasks.test.ts`, `cron-routes.test.ts`, `docs/internal/CRON_ENDPOINTS.md`, `.claude/rules/jobs-sync.md`; home-cluster CronJob (outside this repo) |
| C4 sync pins and docs | — | `packages/triggers/src/ingest/config.test.ts`, `docs/internal/CRON_ENDPOINTS.md`, `.claude/rules/jobs-sync.md` |
| C5 GeoNames geocoder | G1 check 13 export (done) | `packages/triggers/scripts/`, `packages/triggers/data/`, `packages/triggers/src/ingest/` (gazetteer, index, geocoder, config, job-store), `packages/triggers/src/work/backfill-coordinates.ts`, `apps/web/app/api/cron/backfill-coordinates/route.ts`, the two geocode routes (deleted), `map-job.ts`, `apps/web/next.config.ts`, `google-maps.mdx`, `services.ts`, env files, rules, `deviations.md` |
| C6 kept-out counter | — | `packages/triggers/src/ingest/` (ingestor, job-store, fake store, run-sync, route-client), `ingestor.test.ts`, `jobs-sync-route.test.ts` |
| D1 Langfuse flag | — | `packages/ai/src/prompts.ts`, `prompts.test.ts`, `apps/web/.env.example`, `turbo.json`, `docs/internal/SELF_HOSTING.md`, rules, `deviations.md` |
| D2 onboarding bullets | D1 (same file) | `packages/ai/src/prompts.ts`, `prompts.test.ts` |
| D3 live eval set | B4 (same evaluator; its cases assume the 6,000 slice) | `packages/ai/src/evaluation/live-eval/` (new), `.github/workflows/eval-live.yml` (new), `fork-independence.test.ts`, `deviations.md`, `.gitignore`, `.claude/rules/ai-chat.md` |
| E1 e2e ids | — | `tests/e2e/auth.setup.ts`, four specs, `.github/workflows/ci.yml`, `.claude/rules/e2e-tests.md` |
| E2 Sentry 11 and overrides | — | `apps/web/package.json`, `apps/web/next.config.ts`, `package.json`, `pnpm-lock.yaml`, `apps/docs/package.json`, `apps/docs/pnpm-lock.yaml`, `deviations.md` |
| E5 react-hooks v7 | A3 | `packages/eslint-config/`, the files with findings, `pnpm-lock.yaml`, `.claude/rules/web-ui.md` |
| E3 mobile README | — | `apps/mobile/README.md`, `deviations.md` |
| E4 upstream review | — | `docs/upstream-review/`, `AGENTS.md`, `.claude/skills/upstream-review/SKILL.md`, three `docs/*.md` files, git remote (two commits) |

Releases (each tag needs G6): **v0.3.14** A1–A3, B3, D1, D2. **v0.3.15** A4, A5, B1, B2, B4, B5, then G10 (ranking changes; production `EXPLAIN (ANALYZE, BUFFERS)` of Best for me after deploy). **v0.3.16** C1, C2, A6, C3, C5, C6, C7, C8, E2, E5 (then G8). G9 runs before the v0.3.15 measurement. C4, D3, E1, E3 and E4 change tests, CI or docs only and need no release. Each release follows the "Release" section below.

---

## Track A: Best for me

### Task A1: Leave expired jobs out of Best for me

**Files:**
- Modify: `packages/db/src/skill-sql.ts` (it already holds the shared `jobs` SQL helpers) and its export in `packages/db/src/index.ts`, `apps/web/lib/best-for-me.ts:24-32` (`where`), `.claude/rules/web-ui.md` (Best for me bullet: "hidden and expired jobs are left out"), `docs/upstream-review/deviations.md` (new row: Best for me leaves out expired jobs)
- Test: `apps/web/lib/__tests__/best-for-me.integration.test.ts`

**Interfaces:**
- Produces: `jobNotExpired(now: Date): SQL`, built from drizzle operators as `cleanup.ts:160-161` does, so `now` binds through the column encoder (`expires_at` is `timestamp` without time zone): `and(or(isNull(jobs.liveness), ne(jobs.liveness, "expired")), or(isNull(jobs.expiresAt), gte(jobs.expiresAt, now)))`. Exported from `@ever-hust/db`.
- Daily cleanup already deletes date-expired jobs nothing references (`cleanup.ts:21`), so A1 mostly removes evaluated jobs and `liveness = 'expired'` rows.

- [x] **Step 1: Write the failing tests** in the integration file:
  - "leaves out expired jobs": insert jobs with `liveness='expired'`; `expires_at` yesterday; a scored job (evaluation row, high fit) with `expires_at` yesterday; `liveness='uncertain'`; `expires_at` tomorrow. Assert `rows` ids and `total` hold only the last two. Unit-test `jobNotExpired` too: a job whose `expires_at` equals the `now` passed in is kept.
  - "does not pick an expired job to evaluate": `selectBestForMe(user, { limit: 5, offset: 0, unscoredOnly: true })` excludes an unscored expired job.
  - The existing "Berlin, Germany" and seeded cases still pass.
- [x] **Step 2: Run** `BEST_FOR_ME_IT_DATABASE_URL=<hust_test url> pnpm test --runInBand apps/web/lib/__tests__/best-for-me.integration.test.ts`. Expected: both new cases FAIL (expired rows returned).
- [x] **Step 3: Implement** `jobNotExpired` and add `jobNotExpired(new Date())` to `selectBestForMe`'s `where` (covers the page, the count and `unscoredOnly`).
- [x] **Step 4: Run** the same command plus `pnpm test apps/web/lib/__tests__/best-for-me.test.ts`. Expected: PASS. Time the harness on `perf_test`: page median within 10% of before. Run `pnpm test:e2e tests/e2e/authed/recommended.authed.spec.ts` (the seed marks every 11th job expired): PASS.
- [x] **Step 5: Commit** `feat(best-for-me): leave expired jobs out`.

### Task A2: Spend automatic-evaluation tokens only on jobs that start

**Files:**
- Modify: `packages/ai/src/rate-limit.ts` (export two peeks), its re-export from `@ever-hust/ai`, `apps/web/app/api/user/recommended-jobs/evaluate/route.ts:40-55`, `apps/web/lib/best-for-me.ts` (accept `excludeIds`), `.claude/rules/ai-chat.md:37` (the limits are peeked, then `min(rows, auto, free)` of each consumed; jobs that failed today are skipped per pod; it is a module `Map`, not a `Set`)
- Test: `apps/web/lib/__tests__/recommended-jobs-evaluate-route.test.ts`

**Interfaces:**
- Produces: `peekAutoEvaluationLimit(userId: string)` and `peekEvaluationLimit(userId: string)`, each returning the private `peekRateLimit`'s `{ used, remaining, limit }`; `selectBestForMe(userId, { …, excludeIds?: number[] })`.
- Failed-today memory: a module-level `Map<string, { ids: Set<number>; until: number }>` in the route, mark it `shortcut:` like `inFlight` (per pod). Filled from the rejection's `cronDetails`, read by shape as `packages/triggers/src/work/errors.ts:4-6` requires (never `instanceof`): `failed[].jobId`, plus `interrupted[].jobId` where `status === "aborted"`. An entry lasts 24 hours, matching the limits' sliding windows.

- [x] **Step 1: Write the failing tests.** First add `peekEvaluationLimit` and `peekAutoEvaluationLimit` to the test's `@ever-hust/ai` mock, driven by the same counters as `allow(n)` (a peek returns the remaining count without decrementing). Then:
  - "spends no automatic token past the daily limit": free user, free limit `allow(0)`, auto `allow(20)` → response `reason: "limit"`, auto tokens taken `0`.
  - "takes as many automatic tokens as jobs it starts": free `allow(2)`, 5 rows → `jobIds.length === 2`, auto tokens taken `2`.
  - "skips a job that failed today": the first POST's `runBatchEvaluate` rejects with `Object.assign(new Error("partial"), { cronStatus: 500, cronDetails: { failed: [{ jobId: 9, error: "x" }], interrupted: [] } })`; after it settles, the second POST calls `selectBestForMe` with `excludeIds` containing 9.
- [x] **Step 2: Run** `pnpm test apps/web/lib/__tests__/recommended-jobs-evaluate-route.test.ts`. Expected: the 3 new cases FAIL.
- [x] **Step 3: Implement:** `n = min(rows.length, autoRemaining, paid ? Infinity : freeRemaining)`; `n === 0` answers `limit` having consumed nothing; otherwise consume `n` of each, keeping the per-job `break` as the guard against a concurrent chat spend. Pass `excludeIds` only when the set is non-empty, so the existing exact-call assertion (line 61) holds.
- [x] **Step 4: Run** the test file. Expected: PASS, existing cases unchanged.
- [x] **Step 5: Commit** `fix(best-for-me): spend evaluation tokens only on jobs that start, and skip today's failures`.

### Task A3: One reload path for the page and the poller

**Files:**
- Modify: `apps/web/lib/job-list.ts` (add `shouldApplyReload` beside `appendUnique` and `bestForMeOffset`), `apps/web/lib/auto-evaluate.ts:32-37`, `apps/web/hooks/use-auto-evaluate.ts:21-33`, `apps/web/app/(dashboard)/jobs/page.tsx:45-168`, `.claude/rules/web-ui.md:42` (the poll reloads through one function, never toasts, and stops on a failed or dropped reload)
- Test: `apps/web/lib/__tests__/auto-evaluate.test.ts`

**Interfaces:**
- Produces: `shouldApplyReload(s: { pageAtStart: number; pageNow: number; loadMorePending: boolean }): boolean`.
- Changes `runAutoEvaluate` deps to `onProgress: () => Promise<ScoredRow[] | null>` and `isScored: (jobIds: number[], rows: ScoredRow[]) => boolean`, with `type ScoredRow = { id: number; fitBand: string | null }`.
  - Rows: the reload's own rows; `isScored` reads them. A job missing from the rows still counts as scored (today's rule).
  - `null`: the reload could not apply. When the user has loaded more pages, the run ends as scored (today's `pageRef.current > 1` rule); when it was only skipped while Load more was pending, the next poll tries again.
  - Rejection: the reload failed; the run ends with no toast.
- The page extracts the Best for me fetch-and-apply that the initial load and the poll share (it keeps `setProfileEmpty`, `setAutoEvaluate`, `setTotalCount`, `setHasMore` and `pageRef.current = 1` in one place). Only the initial load toasts.

- [x] **Step 1: Write the failing tests:**
  - `shouldApplyReload`: "drops a reload that lands after Load more" (`pageAtStart: 1, pageNow: 2, loadMorePending: false` → `false`); "skips a reload while Load more is pending" (`loadMorePending: true` → `false`); page 1, not pending → `true`.
  - "checks the reload's own rows": `onProgress` resolves with rows where both ids have a `fitBand` → `onProgress` called once, notes `["Scoring your top 2 jobs…", null]`.
  - "stops after a reload dropped by Load more": `onProgress` resolves `null` with the page past 1 → called once, last note `null`.
  - "stops after a failed reload": `onProgress` rejects → called once, last note `null`, `runAutoEvaluate` resolves without throwing.
  - Keep "stops after 12 polls".
- [x] **Step 2: Run** `pnpm test apps/web/lib/__tests__/auto-evaluate.test.ts`. Expected: the new cases FAIL.
- [x] **Step 3: Implement.** `use-auto-evaluate.ts` reads its callbacks through `useEffectEvent` (React 19.2) instead of assigning `callbacks.current` during render; `page.tsx` moves the `jobsRef`/`hiddenRef` writes into `useLayoutEffect`.
- [x] **Step 4: Run** the test file and `pnpm lint`. Expected: PASS. One-off check: the two files show no `react-hooks/refs` finding under react-hooks v7 in a scratch install outside the repo (do not commit the bump).
- [x] **Step 5: Commit** `fix(best-for-me): one reload path for Load more and the scoring poll`.

### Task A4: Match preferred locations as whole words

G1 check 8 is done; the two groups stand.

**Files:**
- Modify: `apps/web/lib/best-for-me.ts:218-222`, `apps/web/lib/match-profile.ts:76-80`, `packages/db/src/helpers.ts` (a regex-escape helper beside `escapeIlike`), `.claude/rules/web-ui.md:31` ("location 10: a whole-word match of a preferred location part, US and UK spellings grouped")
- Test: `apps/web/lib/__tests__/best-for-me.integration.test.ts`, `apps/web/lib/__tests__/match-profile.test.ts`

**Interfaces:**
- Produces: `LOCATION_ALIASES: readonly (readonly string[])[]` in `match-profile.ts` with exactly two groups, `["US", "USA", "United States"]` and `["UK", "GB", "United Kingdom"]`, plus any spelling of those two countries that G1 check 8 shows (for example "United States of America"). Lookup is case-insensitive ("usa", "Us"). `matchProfile` expands a location part found in a group to the whole group, then applies its existing `.slice(0, 20)`.
- Each location matches with `~*` against city, state and country as `(^|[^[:alnum:]])<escaped>($|[^[:alnum:]])` (not `\m…\M`, which misses a part ending in punctuation such as "Washington D.C.").

- [x] **Step 1: Write the failing tests:**
  - Integration "a location matches whole words": preference "US"; jobs at "Austin, UK" (0 location points), "Austin, USA" (10), "Remote, United States" (10). "Washington D.C." matches the preference "Washington D.C.".
  - Unit: `matchProfile` with location "us" yields the three US spellings.
- [x] **Step 2: Run** `pnpm test apps/web/lib/__tests__/match-profile.test.ts` and the integration command from A1. Expected: FAIL ("Austin, UK" scores 10).
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** both tests (PASS; the existing "Berlin, Germany" case still passes) and the `perf_test` harness. Expected: page median ≤ before + 10 ms.
- [x] **Step 5: Commit** `fix(best-for-me): match preferred locations as whole words`.

### Task A5: Give the headline title partial credit

**Files:**
- Modify: `apps/web/lib/best-for-me.ts:42-46,204-206,240-269` (`profileMatchScore`, `titleHitsTable`), `.claude/rules/web-ui.md:31` ("else `round(35 × headline lexemes the title holds / headline lexemes)`"), `docs/upstream-review/deviations.md` (the Best for me title-signal row)
- Test: `apps/web/lib/__tests__/best-for-me.integration.test.ts`, `apps/web/lib/__tests__/best-for-me.test.ts`

**Interfaces:**
- Headline lexemes: `select distinct unnest(tsvector_to_array(to_tsvector('english', <headline>)))`; `n` is their count. Each probe: `to_tsvector('english', title) @@ to_tsquery('simple', quote_literal(lexeme))` (the lexeme is already stemmed; `'simple'` stops a second stemming), so it still uses `jobs_title_search_idx`. `title_hit` becomes `(id, points)` with `points = round(35 * hits::numeric / n)::int` (integer division would give 17, not 18).
- Target roles keep all-words and 35 points. `profileMatchScore`'s title parameter becomes the points SQL (`coalesce(title_hit.points, 0)`) instead of a boolean.

- [x] **Step 1: Write the failing tests:**
  - Integration "a headline earns title points by the share of its words": headline "Software Engineer", no target roles; titles "Software Engineer" (35), "Support Engineer" (18), "Accountant" (0). The existing "Go engineer" vs "Senior Go Engineer" case stays 35.
  - `best-for-me.test.ts`: replace the assertion at lines 85-92 with "titleHitsTable repeats the index expression for each lexeme probe" (the SQL holds `to_tsvector('english', "jobs"."title") @@ to_tsquery('simple'`).
- [x] **Step 2: Run** both files. Expected: FAIL ("Support Engineer" gets 35).
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** both tests (PASS) and the `perf_test` harness. Expected: page median ≤ 150 ms (≈110 ms today).
- [x] **Step 5: Commit** `fix(best-for-me): score a headline by the share of its words a title holds`.

### Task A6: List jobs no sync has seen for 14 days after live ones

Owner decision 2026-12-07, after G1 check 7 showed no expiry data in production. Lands after C2 (it reuses C2's threshold).

**Files:**
- Modify: `apps/web/lib/best-for-me.ts:66-75` (`orderBy`), `.claude/rules/web-ui.md` (Best for me bullet: unseen jobs sort after live ones), `docs/upstream-review/deviations.md` (the A1 row: and unseen jobs sort last)
- Test: `apps/web/lib/__tests__/best-for-me.integration.test.ts`

**Interfaces:**
- Consumes: `UNSEEN_DAYS` (C2, `apps/web/lib/freshness.ts`).
- The ranking's first sort key becomes `(jobs.updated_at < now - UNSEEN_DAYS) asc` (false first), before `fit_score desc nulls last`; `now` is passed in as a parameter, as A1 does. Down-ranked, never hidden: the count and `unscoredOnly` don't change.

- [x] **Step 1: Write the failing test** "lists unseen jobs after live ones": a scored job (high fit) last seen 15 days ago and an unscored job seen today → the unscored job comes first, both are in `rows`, `total` is 2.
- [x] **Step 2: Run** the integration command from A1. Expected: FAIL (the scored job is first).
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** it and `pnpm test apps/web/lib/__tests__/best-for-me.test.ts` (PASS), and the `perf_test` harness: page median within 10% of before.
- [x] **Step 5: Commit** `feat(best-for-me): list jobs no sync has seen for 14 days after live ones`.

## Track B: Skills

### Task B1: Skill synonym groups and compound exceptions

G1 check 9 is done; its added groups are listed under G1.

**Files:**
- Create: `packages/utils/src/skill-synonyms.ts`
- Modify: `packages/utils/src/skill-terms.ts` (`skillAliases`, `textTermsOf`, `jobSkillMatches`), `packages/utils/src/index.ts:17-22` (named re-exports), `packages/db/src/skill-sql.ts` (`jobListsAnySkillKey`) and `packages/db/src/index.ts`, `packages/ai/src/tools/search-jobs.ts:14-27,79` (`skillsCondition`, the skills field description), `apps/web/app/api/v1/jobs/route.ts:101-104`, `.claude/rules/ai-chat.md:47`, `.claude/rules/web-ui.md`, `docs/upstream-review/deviations.md` (extend the "Skills compare by exact text" row with synonyms, compounds and prose-unsafe keys)
- Test: `packages/utils/src/skill-terms.test.ts`, `packages/utils/src/skill-synonyms.test.ts` (new), `packages/ai/src/evaluation/scoring.test.ts`, `packages/ai/src/tools/search-jobs.test.ts`, `apps/web/lib/__tests__/match-profile.test.ts`, `packages/triggers/src/work/fill-search-terms.integration.test.ts`

**Interfaces:**
- Produces in `@ever-hust/utils`:
  - `SKILL_SYNONYM_GROUPS: readonly (readonly string[])[]`: two-way groups. `skillAliases(skill)` appends the other members of any group an alias's key belongs to, de-duplicated by key.
  - `DIRECTED_ALIASES: Readonly<Record<string, readonly string[]>>`, keyed by `normalizeSkill`: one-way extra aliases appended after the group members. Exactly `{ net: ["ASP.NET", ".NET Core", ".NET Framework"] }`, so a `.NET` user matches ASP.NET postings but an ASP.NET user does not match every `.NET` job.
  - `COMPOUND_SKILLS: readonly string[]` = `["React Native", "Snowflake Schema"]`.
  - `skill-synonyms.ts` holds plain literals and imports nothing from `skill-terms.ts` (B5 makes `skill-terms.ts` import from it; a load-time call back would be an ESM cycle). The tests do the normalizing.
  - `TEXT_UNSAFE_KEYS: ReadonlySet<string>` = `net, node, rest, glue, athena, word`.
  - These stay in `@ever-hust/utils`; `@ever-hust/db` must not import utils.
- Produces in `@ever-hust/db`: `jobListsAnySkillKey(keys: string[]): SQL`, one `skill_keys && ${sql.param(keys)}::text[]` probe (GIN supports `&&`). `skillsCondition`, `/api/v1/jobs` and B2 use it once for all alias keys, so the OR doesn't grow with the alias count (per-skill subqueries once pushed searchJobs past the JIT threshold, `.claude/rules/ai-chat.md:47`).
- `textTermsOf` returns null for a `TEXT_UNSAFE_KEYS` key. `jobSkillMatches`'s word-subset branch keeps today's gate (so `.NET` still matches a listed `ASP.NET`) and refuses a job key containing a `COMPOUND_SKILLS` key that contains the alias and differs from it.
- **Scope of the compound rule:** `jobSkillMatches` only (evaluation overlap, cover letter, interview prep). Search and Best for me still find `react` in a listed "React Native" through `job_search_terms.terms` until B5 changes the tokenizer and G10 rewrites the rows.
- Starter list: the 37 groups in `docs/superpowers/research/2026-12-08-open-decisions/skill-synonyms.md` §4, with R1's `.NET` (`[".NET", "dotnet"]`) and OAuth groups, then checked against G1 check 9: add a group for a production spelling seen at least 5 times; drop none without a reason in the commit message. Check the `AI` and `ML` groups against `MENTION_UBIQUITY_MAX` (a group's mention share rises when it gains aliases).
- Known and accepted: a job listing both `Postgres` and `PostgreSQL` counts two job skills in `cvSkillOverlap`'s denominator; both match, so the ratio is unaffected. Stored evaluations keep their old overlap line.

- [x] **Step 1: Write the failing tests:**
  - `skill-terms.test.ts`, as a table: PostgreSQL↔Postgres both ways through `jobSkillMatches` and `textMentionsSkill`; Go→Golang listed and text; React vs listed React Native false (`jobSkillMatches` only; `textMentionsSkill` stays true); React Native vs React Native true; Snowflake vs Snowflake Schema false; .NET vs listed ASP.NET true; .NET in prose "ASP.NET Core APIs" true; an ASP.NET user vs listed `.NET` false; .NET vs prose "grow net revenue" false; "a text-unsafe alias never matches prose" (REST vs "the rest of the team" false). Unchanged: Java/JavaScript false, C vs C#/C++ false, Azure vs Microsoft Azure true.
  - `skill-synonyms.test.ts`: every member normalizes to a distinct non-empty key; no key in two groups; no member is a level word; every compound has at least 2 words; every unsafe key is a member's key or word.
  - `scoring.test.ts`: `cvSkillOverlap(["PostgreSQL"], ["Postgres"]).ratio` is 1.
  - `search-jobs.test.ts`: the condition holds one `skill_keys &&` probe carrying every alias key; change "matches a skill under three letters only where the job lists it" to use `R` (no group); update the Node.js case to the expanded raws; the skills description reads "A skill under 3 letters with no longer synonym (R, C) matches only listed skills" and keeps its "list or mention" and "keywords" wording.
  - `match-profile.test.ts`: a user with `Postgres` and `PostgreSQL` gets one ranking skill whose keys hold both.
  - Integration: `PostgreSQL` finds a job listing `Postgres` and one whose description says Postgres; `.NET` does not find "net revenue".
- [x] **Step 2: Run** `pnpm test packages/utils packages/ai/src/evaluation/scoring.test.ts packages/ai/src/tools/search-jobs.test.ts apps/web/lib/__tests__/match-profile.test.ts`. Expected: the new cases FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** the unit tests, the fill integration test (`JOBS_SYNC_IT_DATABASE_URL=<url> pnpm test --runInBand packages/triggers/src/work/fill-search-terms.integration.test.ts`), the `perf_test` Best for me harness (page median ≤ 300 ms), and `EXPLAIN (ANALYZE)` of searchJobs with 20 grouped skills on `perf_test` (no JIT). After release, home-cluster runs `EXPLAIN (ANALYZE, BUFFERS)` of Best for me for the owner's profile on the standby.
- [x] **Step 5: Commit** `feat(skills): match skill synonyms, and stop evaluations counting React for React Native`.

### Task B2: Job alerts match listed skills the way search does

**Files:**
- Modify: `packages/triggers/src/work/job-alerts.ts:550-557`, `docs/upstream-review/deviations.md` (the same skills row: alerts now match case-insensitively and through synonyms), `.claude/rules/jobs-sync.md` if it states the alert filter
- Test: `packages/triggers/src/work/job-alerts.test.ts`, `packages/triggers/src/work/fill-search-terms.integration.test.ts`

**Interfaces:**
- Consumes: `skillAliases`, `normalizeSkill` (B1); `jobListsAnySkillKey` (B1) and `jobListsAnySkill` from `@ever-hust/db`.
- Replaces `jobs.skills ?| array[...]` with one `jobListsAnySkillKey` over every alert skill's alias keys OR `jobListsAnySkill` over their raw aliases (jobs with no side row). No description mentions (R6).

- [x] **Step 1: Write the failing tests.** The alerts test runs on a fake database that ignores criteria, so assert the rendered jobs SELECT (the `render()` helper at line 40): for alert skills `["python", "Postgres"]` the params hold the keys `python`, `postgres`, `postgresql` and the raws `python`, `Postgres`, `PostgreSQL`; the SQL holds `"job_search_terms"."skill_keys"`, no `"job_search_terms"."terms"` and no `?|`. Behaviour on real rows: a case in the fill integration test where an alert skill `postgres` finds a job listing `PostgreSQL` and not a job that only mentions it in its description.
- [x] **Step 2: Run** `pnpm test packages/triggers/src/work/job-alerts.test.ts`. Expected: FAIL (the SQL still has `?|`).
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** it and the integration case. Expected: PASS.
- [x] **Step 5: Commit** `fix(alerts): match alert skills case-insensitively and through synonyms`. The commit body says what users will see: alerts can now include jobs listing a differently cased or synonymous skill, so some digests grow.

### Task B3: Count description skill mentions over the whole text

**Files:**
- Modify: `packages/ai/src/tools/evaluate-job.ts:134,153-160,196,229`
- Test: `packages/ai/src/tools/evaluate-job-skills.test.ts`

- [x] **Step 1: Write the failing test** "finds a skill mentioned after 3,000 characters": a job with no listed skills, "Kubernetes" only at character 9,000 and a unique marker word at character 7,000 (past B4's 6,000 slice too, so the test holds after B4), profile has Kubernetes → the prompt's overlap line names Kubernetes and the prompt does not contain the marker (the description section is cut).
- [x] **Step 2: Run** `pnpm test packages/ai/src/tools/evaluate-job-skills.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement:** pass the full `job.description` to `overlapLine` (`jobSearchTerms` caps at 20,000 itself); keep the 3,000 slice for the prompt and the deal-breaker evidence.
- [x] **Step 4: Run** it. Expected: PASS.
- [x] **Step 5: Commit** `fix(evaluate): find description skills past the prompt's 3,000 characters`.

### Task B4: Read 6,000 description characters in the evaluation

After B3 (same file). R17: G1 second-round check 10 found 41% of recent descriptions over 3,000 characters (12,008 of 29,299; p50 2,245, p90 7,259), above the 25% trigger. The cut also hides a deal-breaker stated after character 3,000, because `jobText` (deal-breaker verification) reads the same slice. Research: `deferred-chores.md` §3.

**Files:**
- Modify: `packages/ai/src/tools/evaluate-job.ts:120-134` (`EVALUATION_DESCRIPTION_CHARS = 6_000`, a named constant used by `jobTextFields`), `.claude/rules/ai-chat.md` (the evaluation reads 6,000 characters; the prompt and deal-breaker verification use the same slice)
- Test: `packages/ai/src/tools/evaluate-job-deal-breakers.test.ts`, `packages/ai/src/tools/evaluate-job-skills.test.ts`

- [x] **Step 1: Write the failing tests:** a deal-breaker quote at character 4,500 is kept as a verified hit (today it is dropped as not in the text); the prompt holds a marker at character 5,900 and not one at character 6,100.
- [x] **Step 2: Run** `pnpm test packages/ai/src/tools/evaluate-job-deal-breakers.test.ts packages/ai/src/tools/evaluate-job-skills.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement.** Leave `get-job-details.ts:61` (the chat tool's 3,000) alone: it is a display excerpt, not a scorer.
- [x] **Step 4: Run** them. Expected: PASS. Cost: about +7% per evaluation call (about $0.0015 per call on Sonnet 5.5 for +3,000 characters, estimated at 4 characters a token); D3's first run records the real figure.
- [x] **Step 5: Commit** `feat(evaluate): read 6,000 description characters, so late deal-breakers count`.

### Task B5: Stop "React Native" putting "react" in a job's search terms

After B1 (it reads `COMPOUND_SKILLS`). R18: G1 second-round check 11 found 80 of the 1,333 jobs whose terms hold `react` (6%) mention React only as "React Native", above the 5% trigger. Research: `deferred-chores.md` §4.

**Files:**
- Modify: `packages/utils/src/skill-terms.ts:90-103` (`jobSearchTerms`), `packages/triggers/src/work/fill-search-terms.ts` (a `rewrite` mode), `apps/web/app/api/cron/fill-search-terms/route.ts` (accepts `{ mode: "rewrite", cursor }`), `.claude/rules/jobs-sync.md`, `.claude/rules/web-ui.md` (Best for me's text hits)
- Test: `packages/utils/src/skill-terms.test.ts`, `packages/triggers/src/work/fill-search-terms.integration.test.ts`, `apps/web/lib/__tests__/cron-routes.test.ts`

**Interfaces:**
- `jobSearchTerms`: within each field, leave out a word when every occurrence of it is the head of a `COMPOUND_SKILLS` phrase; keep the pair, and keep the word when it also appears on its own in any field.
- `runFillSearchTerms({ mode?: "fill" | "rewrite", cursor?: number, batchSize, budgetMs, database })` (existing options keep their names; the result stays `FillSearchTermsResult` plus `cursor` and `done`). Fill mode is unchanged. Rewrite mode walks `jobs.id > cursor` in id order, in `batchSize` batches, until the budget (`deadlineFrom`, 240 s). It upserts with `writeSearchTermsFor(db, ids, "rewrite")`, a third mode: `onConflictDoUpdate` with `setWhere: terms IS DISTINCT FROM excluded.terms OR skill_keys IS DISTINCT FROM excluded.skill_keys`, so only changed rows are written (unchanged rows would churn GIN-indexed tuples, which G9 is fixing). It flushes the GIN pending lists after each batch that wrote (`.claude/rules/jobs-sync.md:44`) and returns `{ written, cursor, done }` (`done` when a batch is short). Idempotent; resumable from any cursor.
- The route passes a Zod schema `{ mode?: "rewrite", cursor?: number }` as `createCronHandler`'s third argument; an empty body stays fill mode (C3's daily task sends `{}`). The response carries the cursor at `result.cursor`.

- [x] **Step 1: Write the failing tests:** "React Native" alone → terms lack `react`, hold `react native`; "React and React Native" → both; "React Native" in the description and "React" in the title → both; `Snowflake Schema` alone → no `snowflake`; a title ending "React" and a description starting "Native …" → `react` kept (no compound across a field boundary). Flip B1's `textMentionsSkill` React / "React Native" case to false. Integration: a rewrite over three jobs, one holding stale terms, writes 1 and returns `done: true`; a second rewrite from cursor 0 writes 0. `cron-routes.test.ts`: the fill row expects `[{}]`, a rewrite row expects `[{ mode: "rewrite", cursor: 5 }]`.
- [x] **Step 2: Run** `pnpm test packages/utils/src/skill-terms.test.ts` and `JOBS_SYNC_IT_DATABASE_URL=<url> pnpm test --runInBand packages/triggers/src/work/fill-search-terms.integration.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** them. Expected: PASS.
- [x] **Step 5: Commit** `fix(skills): stop React Native counting as React in search terms, and add an in-place terms rewrite`.
- [x] **Production:** gate G10 after the release deploys.

## Track C: Job data and sync

### Task C1: Decode HTML entities at ingest

**Files:**
- Create: `packages/utils/src/html-entities.ts`
- Modify: `packages/utils/src/index.ts`, `packages/triggers/src/map-job.ts:14-60`
- Test: `packages/utils/src/html-entities.test.ts`, `packages/triggers/src/map-job.test.ts`, `packages/triggers/src/ingest/job-store.integration.test.ts`

**Interfaces:**
- Produces: `decodeHtmlEntities(text: string): string`. One regex pass `&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]{1,31});` (case-insensitive) with a lookup of the named entities seen in job text (`amp lt gt quot apos nbsp ndash mdash lsquo rsquo ldquo rdquo hellip eacute egrave uuml ouml auml reg trade copy`) plus numeric references; unknown names stay as written. A second pass runs only when the first produced a new entity (double-escaped text).
- `mapJobToDb` decodes `title`, `companyName`, `companyIndustry`, `department`, `team`, `locationCity`, `locationState`, `locationCountry` first, then passes the decoded title and location to `deriveWorkMode` (`map-job.ts:14-20`), so the title rule reads decoded text. Never `description` or `companyDescription`: Markdown decodes those on render, and decoding could turn `&lt;script&gt;` text into markup.
- All these columns are in `CONTENT_COLUMNS` (`job-store.ts:175-201`), so a decoded value rewrites the row and its side row once.

- [x] **Step 1: Write the failing tests:**
  - Helper: `R&amp;D Engineer` → `R&D Engineer`; `&amp;amp;` → `&`; `&#8217;` and `&#x2019;` → `’`; `&#xF8;`, `&#xE6;`, `&#xE5;` → `ø`, `æ`, `å` (jobindex's Danish titles, G1 check 2); `&#038;` → `&`; `&foo;` unchanged; `AT&T` unchanged.
  - `map-job.test.ts`: `Marks &amp; Spencer` company decoded; a description containing `&lt;p&gt;` untouched.
  - Integration "rewrites an escaped title once": insert a row titled `R&amp;D` with SQL (a sync now decodes), sync the same job, assert the title is `R&D` and its side row was rewritten; a third sync writes nothing.
- [x] **Step 2: Run** `pnpm test packages/utils/src/html-entities.test.ts packages/triggers/src/map-job.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** those plus `JOBS_SYNC_IT_DATABASE_URL=<url> pnpm test --runInBand packages/triggers/src/ingest/job-store.integration.test.ts`. Expected: PASS.
- [x] **Step 5: Commit** `fix(sync): decode HTML entities in titles, companies and locations`.
- [x] **Step 6: Cross-repo.** Send the Trommel coordinator a spec request: decode in `normalizeJobPost` for `COLLAPSE_KEYS`, `LOCATION_COLLAPSE_KEYS`, `companyIndustry`, `department`, `team`, single pass (`entities`' `decodeHTML` or a fixed `decodeHtmlEntities`); `dedupKey` changes once for affected jobs. Evidence: `docs/superpowers/research/2026-12-08-open-decisions/job-data.md` §1.
- [x] **Step 7: skipped (G1 check 5: no row is older than 14 days, so every escaped row is fixed on its next sighting).** Kept for reference, in case a later check shows stale escaped rows: propose a code backfill shaped like `runBackfillWorkMode` (select by the entity regex, decode in TypeScript, update the decoded columns, delete then refill their side rows). Production write: the owner's yes.

### Task C2: Badge jobs not seen for 14 days

Lands after A5 and B1: it adds `updatedAt` to select lists those tasks also edit. G1 check 4 passed (no site had rows unseen for 14 days; see G1).

**Files:**
- Modify: `apps/web/lib/freshness.ts:22,34-62`, `apps/web/lib/apply-caution.ts:22-26` (reason for `unseen`: "Not seen in a recent sync. Confirm it's still open."), `apps/web/components/canvas/job-card.tsx:47-49,112` (`JobCardData.updatedAt?`, passed as `lastSeenAt`). Add `updatedAt: jobs.updatedAt` to the row selects in `apps/web/app/api/v1/jobs/route.ts:113-143` (also add `expiresAt` and `liveness`, which it doesn't send today, so the jobs page never shows "Expired"), `apps/web/lib/best-for-me.ts` (row select near line 105) and `packages/ai/src/tools/search-jobs.ts:157-183`. `apps/web/app/api/v1/jobs/[jobId]/route.ts:98` already selects it.
- Test: `apps/web/lib/freshness.test.ts`, `apps/web/lib/apply-caution.test.ts`, `apps/web/lib/__tests__/job-card-fit.test.ts`

**Interfaces:**
- `computeFreshness` input gains a required `lastSeenAt: string | Date | null` (required, so `pnpm check-types` flags every caller that doesn't pass it; `JobCardData.updatedAt` stays optional and is passed as `lastSeenAt: job.updatedAt ?? null`); the state union gains `"unseen"` with label `"Not seen recently"`, in `CAUTION_STATES`. `UNSEEN_DAYS = 14` (matches `MERGE_TAKEOVER_DAYS`; `updated_at` refreshes at most weekly).
- Precedence: expired (liveness or `expires_at`) > unseen > liveness `uncertain` > the date states. Never hidden. The badge is C2; sorting unseen jobs last in Best for me is A6.

- [x] **Step 1: Write the failing tests:** posted 5 days ago and seen 13 days ago → `fresh`; posted 5 days ago and seen 15 days ago → `unseen`, caution; expired and unseen → `expired`; unseen and `uncertain` → `unseen`; `lastSeenAt` null → today's result unchanged. `apply-caution.test.ts`: an unseen job gets the caution with its reason. `job-card-fit.test.ts`: a card whose `updatedAt` is 15 days old shows "Not seen recently".
- [x] **Step 2: Run** `pnpm test apps/web/lib/freshness.test.ts apps/web/lib/apply-caution.test.ts apps/web/lib/__tests__/job-card-fit.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement** and add `updatedAt` to the three selects (`JobCardData.updatedAt` is optional, so check-types won't find a select that omits it: check all three by hand).
- [x] **Step 4: Run** the tests, `pnpm check-types`, `pnpm lint`. Expected: PASS.
- [x] **Step 5: Commit** `feat(jobs): mark jobs no sync has seen for 14 days`.

### Task C3: Run the search-terms fill every day

**Files:**
- Create: `packages/triggers/src/fill-search-terms.ts` (the Trigger wrapper; the work lives in `work/fill-search-terms.ts`; shaped like `cleanup.ts`: `fillSearchTermsTask` (id `fill-search-terms`) plus `fillSearchTermsSchedule` (id `daily-fill-search-terms`, cron `30 3 * * *`), gated by `runsOnTrigger()`)
- Modify: `packages/triggers/src/cron-endpoints.ts` (`fillSearchTerms: "/api/cron/fill-search-terms"`, `CRON_TIMEOUTS_MS.fillSearchTerms = 290_000`), `packages/triggers/src/index.ts` (export both), `apps/web/app/api/cron/fill-search-terms/route.ts:9-12` (its "no Trigger task" comment), `docs/internal/CRON_ENDPOINTS.md:28-29` (first column "`daily-fill-search-terms` (03:30 UTC), `fill-search-terms`", Trigger timeout 290 s), `.claude/rules/jobs-sync.md`
- Test: `packages/triggers/src/tasks.test.ts`, `apps/web/lib/__tests__/cron-routes.test.ts` (already covers the route)

- [x] **Step 1: Write the failing tests** in `tasks.test.ts`: add `{ name: "fill-search-terms", task: fillSearchTermsTask, path: CRON_ENDPOINTS.fillSearchTerms, body: {} }` and the matching `daily-fill-search-terms` entry to the `cases` table (`:63-110`); add `"fill-search-terms": null, "daily-fill-search-terms": "30 3 * * *"` to the exact id→cron map (`:138-156`); add `"fill-search-terms.ts"` to `thinFiles` (`:243-251`).
- [x] **Step 2: Run** `pnpm test packages/triggers/src/tasks.test.ts`. Expected: FAIL (module not found).
- [x] **Step 3: Implement.** A run that ends with `remaining > 0` needs no retry; the next day continues. The fill route logs `[fill-search-terms] wrote <n> missing side rows` at `warn` when `written > 0` in fill mode only (no `mode` in the body; a B5 rewrite never logs it): the ingestor writes side rows itself, so any the fill writes mean side-row writes failed (the fallback's reopen trigger, R19). Test in `apps/web/lib/__tests__/cron-routes.test.ts` with the mocked `runFillSearchTerms` resolving `{ written: 2, … }`: fill mode warns once, rewrite mode doesn't.
- [x] **Step 4: Run** it and `pnpm test apps/web/lib/__tests__/cron-routes.test.ts`. Expected: PASS.
- [x] **Step 5: Commit** `feat(sync): fill missing search-term rows every day`.
- [x] **Step 6: Cross-repo (approved, R6(a)):** production schedules through k8s CronJobs kept outside this repo. Ask home-cluster to add a `fill-search-terms` CronJob at `30 3 * * *` next to `cleanup`, calling `POST /api/cron/fill-search-terms` with `{}` and `CRON_SECRET`, and to report or alert when a run's `written` is above 0 (R19's second trigger).

### Task C4: Pin the sync request fields and document SmartRecruiters' robots lines

**Files:**
- Modify: `packages/triggers/src/ingest/config.test.ts`, `docs/internal/CRON_ENDPOINTS.md` (the bullets after the full-schedule table, `:106-112`), `.claude/rules/jobs-sync.md`

- [x] **Step 1: Write the test** "sync requests carry only the allowed fields": build both plans with `buildSyncPlan({ mode }, env, now, "v1")` (full mode returns no inputs under the default contract), assert `inputs.length > 0`, then that every `input`'s keys are a subset of `descriptionFormat, distance, country, searchTerm, siteCategories, resultsWanted` and none is `linkedinFetchDescription` or `descriptionDepth` (Trommel F3: they raise cost or cap Softy).
- [x] **Step 2: Run** `pnpm test packages/triggers/src/ingest/config.test.ts`. Expected: PASS, since it pins current behaviour. Add `descriptionDepth` to `BASE_INPUT` locally once to see it fail, then revert.
- [x] **Step 3: Docs:** "Expect about 217 `robots_disallowed` problem sources from SmartRecruiters company sources on a full run. It is in `STALE_WARN_REASONS` (`run-sync.ts:493`): a warning, not a failure." Rule line: never add those two fields to shared sync requests.
- [x] **Step 4: Commit** `test(sync): pin the fields shared sync requests send`.

### Task C5: Geocode job locations from a bundled GeoNames file

Replaces the earlier "pause Google until midnight Pacific" task (R14). G2 confirmed the hourly refusals; this task removes the cause: the sync stops calling Google. Research: `docs/superpowers/research/2026-12-08-open-decisions/geocoding-terms.md`.

**Files:**
- Create: `packages/triggers/scripts/build-gazetteer.ts` (downloads GeoNames `cities5000.zip`, `admin1CodesASCII.txt`, `countryInfo.txt` and `shapes_simplified_low.json.zip`; writes the trimmed, gzipped data file with the GeoNames version and download date in its header), `packages/triggers/data/gazetteer.json.gz` and `packages/triggers/data/README.md` (source, licence, the attribution line, how to regenerate), `packages/triggers/src/ingest/gazetteer.ts`, `packages/triggers/src/work/backfill-coordinates.ts` (shaped like `backfill-work-mode.ts`), `apps/web/app/api/cron/backfill-coordinates/route.ts`
- Modify: `packages/triggers/src/ingest/index.ts:61` (`geocode: gazetteerGeocoder()`), `packages/triggers/src/ingest/geocoder.ts` (remove the stored-coordinate stage, `findCoordsForLocations`/`loadStoredCoords` at `:41-46,308-348,423-450`, so coordinates come only from the gazetteer; log lines say GeoNames; raise the per-run caps at `packages/triggers/src/ingest/config.ts:181` to 5,000, since a lookup now costs microseconds), `packages/triggers/src/ingest/job-store.ts` (drop the two stored-coordinate queries), `packages/triggers/src/index.ts:25`, `apps/web/next.config.ts` (`outputFileTracingIncludes: { "/api/jobs/sync": ["../../packages/triggers/data/**"], "/api/cron/backfill-coordinates": ["../../packages/triggers/data/**"] }`), `apps/docs/src/content/docs/google-maps.mdx` (the GeoNames attribution line; drop `/api/geocode`, the sync's Google calls, the server-key Geocoding steps and the old backfill; the backfill is the cron route), `apps/docs/src/lib/services.ts:26` (Google draws the map and receives typed filter text, no longer job addresses), `.claude/rules/api-routes.md:20`, `docs/internal/SELF_HOSTING.md:154`, `apps/web/.env.example:414` and `turbo.json:20` (`GOOGLE_MAPS_SERVER_KEY` is no longer used: remove it), `docs/upstream-review/deviations.md` (new row: upstream geocodes with Google), `.claude/rules/jobs-sync.md` (new bullet: the sync never sends a location to Google; coordinates come from the bundled gazetteer; its test)
- Delete: `apps/web/app/api/geocode/route.ts` (no caller in the app), `apps/web/app/api/admin/geocode/route.ts` (replaced by the cron route), `geocodeLocation` (`packages/triggers/src/map-job.ts:90-160`, unused) and its re-export, `googleGeocoder`/`googleGeocoderFromEnv` (`geocoder.ts:92-144`) and their tests (`geocoder.test.ts:315-318`)
- Test: `packages/triggers/src/ingest/gazetteer.test.ts` (new), `packages/triggers/src/ingest/geocoder.test.ts`, `packages/triggers/src/work/backfill-coordinates.integration.test.ts` (new), `apps/web/lib/__tests__/cron-routes.test.ts` (the new route's row), `apps/docs/src/lib/services.test.ts`

**Interfaces:**
- Produces: `gazetteerGeocoder(): GeocodeFn` (the existing injected type, `geocoder.ts:37`). It loads the data once per process. The loader resolves the file from `process.cwd()`, trying `packages/triggers/data/<file>` then `../../packages/triggers/data/<file>`, and throws naming both paths when neither exists. Never `import.meta.dirname`: `@ever-hust/triggers` is bundled into `.next/server/chunks`.
- Matching: country by ISO2, ISO3 or name (aliases: "United States", "USA", "UK", "Netherlands"); state by admin1 code or name; city by name, ASCII name or Latin-script alternate name, case- and accent-insensitive; several matches → the most populous. A code in the state position (`CA`, `IN`, `DE`, `GA`) is tried as an admin1 code of the country given, or of the US first when no country is given. Parser rules: read the `US, WA; Seattle` form, and retry the part before the first comma when the full city string doesn't match. A country-only key returns that country's point. No match → `zero_results`; never `quota` or `denied`.
- Data (measured 2026-12-08 on all 5,833 production location keys, `geocoding-terms.md` "Match rate"): `cities5000`, alternate names kept but Latin-script only (about 2.5 MB gzipped). It matches 73.7% of rows (87.5% of rows that name a place; the rest are empty or "Remote") and keeps coordinates for 94.2% of the rows that have them today. `cities1000` adds only 0.8 points; dropping alternate names costs 5.6.
- Country points: GeoNames' city files have no country coordinates, but 29.3% of rows name only a country, and Google gave them a country centroid. The generator adds one point per country, computed from `shapes_simplified_low.json.zip` (same CC BY 4.0 licence) as the polygon centroid, snapped into the polygon when it falls outside. Without this the map would lose about half of today's markers.
- `runBackfillCoordinates({ cursor?: number, batchSize = 1000, budgetMs, database })`: walks jobs that have any location part, `id > cursor`, in id order, until the budget. Matched keys get the gazetteer's coordinates and unmatched keys get null; it writes only rows whose value changes and never sets `updated_at` (the last-seen marker). Returns `{ updated, cleared, cursor, done }`. The route: CRON_SECRET, `createCronHandler` with a Zod body `{ cursor?: number }`.
- Unmatched keys stay null. No paid fallback in v1.

- [x] **Step 1: Measure.** Done 2026-12-08 on the G1 check 13 export (cities15000 / 5000 / 1000: 72.4 / 73.7 / 74.5% of rows). Choice above.
- [x] **Step 2: Write the failing tests.** `gazetteer.test.ts`: "Austin, TX, US" and "Austin, Texas, United States" both match Austin, Texas; "US, WA; Seattle" matches Seattle; "Wilmington, DE" with no country is Delaware, and "Berlin" with country "DE" is Germany; "Springfield, US" picks the most populous Springfield; country by `DE`, `DEU` and `Germany`; "Netherlands" and a country-only "Germany" return a point inside the country; "Berlin, Brandenburg" with no country retries "Berlin"; "København" and "Copenhagen" both match; "Remote" and "Greater London" with no country give `zero_results`. `geocoder.test.ts`: a run with the gazetteer injected fills coordinates and makes no network call; a key that has stored coordinates still takes the gazetteer's, and no stored lookup is made. `backfill-coordinates.integration.test.ts`: a row holding other coordinates is overwritten, an unmatched row is cleared, `updated_at` is unchanged, and a second run writes 0. A guard test: no file under `packages/triggers/src` or `apps/web/app` contains `maps.googleapis.com/maps/api/geocode`.
- [x] **Step 3: Run** `pnpm test packages/triggers/src/ingest` and `JOBS_SYNC_IT_DATABASE_URL=<url> pnpm test --runInBand packages/triggers/src/work/backfill-coordinates.integration.test.ts`. Expected: FAIL.
- [x] **Step 4: Implement**, and commit the generated data file.
- [x] **Step 5: Run** the tests (PASS), `pnpm test apps/web/lib/__tests__/cron-routes.test.ts`, `pnpm --dir apps/docs test`, `pnpm check-types`, `pnpm lint`, `pnpm build`, then `ls apps/web/.next/standalone/packages/triggers/data/` and, in the built web image, `docker run --rm --entrypoint ls <image> /app/packages/triggers/data`: the file is there.
- [x] **Step 6: Commit** `feat(sync): geocode job locations from a bundled GeoNames file instead of Google`.
- [x] **Backfill:** gate G8 (approved), after the release deploys.

### Task C6: Count complete descriptions a merge keeps out

Research: `docs/superpowers/research/2026-12-08-open-decisions/later-items.md` §3. No behaviour change; it measures whether the description guard's deferred takeover rule is needed after Trommel 0.7.0 (R21, gate G11).

**Files:**
- Modify: `packages/triggers/src/ingest/ingestor.ts` (`IngestCounters`, `:41-70`), `packages/triggers/src/ingest/job-store.ts` (`ExistingJobRef` and `findExisting`'s select gain `descriptionComplete`), `packages/triggers/src/ingest/testing/fake-store.ts`, `packages/triggers/src/ingest/run-sync.ts` (summary type and line, `:650-653`), `packages/triggers/src/ingest/route-client.ts:141-160` (the summary literal)
- Test: `packages/triggers/src/ingest/ingestor.test.ts`, `apps/web/lib/jobs-sync-route.test.ts`

**Interfaces:**
- Produces two ingest counters, printed in the run summary:
  - `completeTextsReceived` (`completeReceived=<n>`): every valid incoming job with `descriptionComplete === true`.
  - `completeTextsKeptOut` (`completeKeptOut=<n>`): such a job dropped at one of four sites: pass-1 `isCopy` (`ingestor.ts:474`) and pass-2 `isCopy` (`:519`), counted unconditionally (an upper bound, since the kept copy may itself be complete); a kept merge onto a row written this run (`:508`), counted only when that batch row's `descriptionComplete !== true`; a kept merge onto a fresh stored owner (`:529`, `!mergeMayTakeOver`) whose `description_complete` is not true.

- [x] **Step 1: Write the failing tests:** one case per site (count 1 each), a kept merge onto an owner that is already complete (count 0), and `completeReceived` counting every complete incoming job.
- [x] **Step 2: Run** `pnpm test packages/triggers/src/ingest/ingestor.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** `pnpm test packages/triggers apps/web/lib/jobs-sync-route.test.ts` and `pnpm check-types`. Expected: PASS.
- [x] **Step 5: Commit** `feat(sync): count complete descriptions received and kept out by merges`.

### Task C7: Keep a stored expiry when a sync sends none

R22. Research: `docs/superpowers/research/2026-12-08-open-decisions/expires-at-retention.md`.

**Files:**
- Modify: `packages/triggers/src/ingest/job-store.ts` (move `jobs.expiresAt` out of `CONTENT_COLUMNS`, `:175-201`, into its own effective value `coalesce(<incoming>, jobs.expires_at)`, used in `upsertSet` and compared in `contentChanged` the way `incomingSignals` is, and listed in `COMPARED_COLUMNS`), `packages/triggers/src/ingest/testing/fake-store.ts` (same rule), `.claude/rules/jobs-sync.md`, `docs/upstream-review/deviations.md` (a row: upstream overwrites it)
- Test: `packages/triggers/src/ingest/job-store.test.ts`, `packages/triggers/src/ingest/job-store.integration.test.ts`

**Interfaces:**
- A non-null incoming `expiresAt` always wins, earlier or later than the stored one. A null incoming value keeps the stored one, on a normal upsert and on a merge takeover (same posting). A row whose only difference is a null incoming expiry is not rewritten (no `updated_at` change beyond the weekly refresh, no side-row rewrite).

- [x] **Step 1: Write the failing tests** (integration, `JOBS_SYNC_IT_DATABASE_URL`): sync a job with `expiresAt`, sync it again without: the date stays and the second sync writes nothing; sync it with a later date: the later date is stored; sync it with an earlier date: the earlier date is stored. A merge takeover by a copy with no expiry keeps the owner's date. Unit: the SQL-shape test for the `SET` and the comparison.
- [x] **Step 2: Run** them. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** them, `pnpm test packages/triggers`, `pnpm check-types`. Expected: PASS.
- [x] **Step 5: Commit** `fix(sync): keep a stored expiry when a sync sends none`.
- [x] **Step 6: Cross-repo (after v0.3.16 is live):** tell the Trommel coordinator the Assay version, so Q-160 can send Dice's expiry; start G12's week from the Trommel release that does.

### Task C8: Drop jobs outside the allowed countries at sync

R23. After C5 (it reuses the gazetteer's country matching). Data: the production read of 2026-12-08 in R23.

**Files:**
- Create: `packages/triggers/src/ingest/country-filter.ts`
- Modify: `packages/triggers/src/ingest/gazetteer.ts` (export the country matcher C5 builds, `countryCodeOf(value: string): string | null`, ISO2 / ISO3 / name / alias → ISO2), `packages/triggers/src/ingest/config.ts` (`JOBS_SYNC_COUNTRIES`, parsed like the category settings: comma-separated ISO2 codes, upper-cased, unknown codes warned and dropped, unset or blank → off; `JOBS_SYNC_COUNTRIES_MODE`: `dry-run` (default, also for an unknown value, warned) or `drop`, parsed like `JOBS_CLEANUP_MODE`), `packages/jobs-api/src/types.ts` (the job schema accepts `locations: { city?, state?, country? }[]` and `countryCode`, both optional and `.catch(undefined)` like `location`), `packages/triggers/src/ingest/ingestor.ts` (`IngestCounters.outOfCountry`, the drop right after validation and before dedup, the received equation in its header comment), `packages/triggers/src/ingest/run-sync.ts` (summary `outOfCountry=<n>`), `packages/triggers/src/ingest/route-client.ts` (the summary literal), `apps/web/.env.example`, `docs/internal/SELF_HOSTING.md`, `docs/internal/CRON_ENDPOINTS.md` (the settings table), `.claude/rules/jobs-sync.md`, `docs/upstream-review/deviations.md` (a row: upstream stores every job)
- Test: `packages/triggers/src/ingest/country-filter.test.ts` (new), `packages/triggers/src/ingest/ingestor.test.ts`, `packages/triggers/src/ingest/config.test.ts`, `packages/jobs-api/src/types.test.ts`

**Interfaces:**
- `jobCountries(job: JobPostDto): Set<string>`: the ISO2 codes of `location.country`, every `locations[].country`, and `countryCode`, each through `countryCodeOf`; values it does not recognise ("Remote", "Worldwide", "Anywhere", "North America") add nothing. Region names that are wholly outside the US ("Europe", "EMEA", "APAC", "LATAM", "Asia", "Africa", "Oceania", "South America") count as one recognised non-allowed place, so a job tagged only "Europe" is dropped. Keep that list in `country-filter.ts`.
- `outsideCountries(job, allowed: ReadonlySet<string>): boolean`: true only when `allowed` is non-empty, the job has at least one recognised place, and none is in `allowed`. A job with no recognised country is kept.
- In `drop` mode a job outside the countries writes nothing and is not merged; it counts in `outOfCountry` only. In `dry-run` mode it is ingested as today and still counted. Either way the first five per site per run are logged at info with site, `location`, `locations[]` and `countryCode`, so the operator can check the samples before switching to `drop` (G13).

- [x] **Step 1: Write the failing tests.** `country-filter.test.ts`: "United States", "US", "USA", "u.s.a." → US; "INDIA" → IN; "Germany" and "GERMANY" → DE; "Remote" and "" → nothing; with allowed {US}: Singapore dropped, no country kept, "Europe" dropped, `location` Brazil with `locations` [Brazil, United States] kept, `countryCode` "US" with `location` Canada kept; allowed empty → nothing dropped. `ingestor.test.ts`: with `JOBS_SYNC_COUNTRIES=US` and mode `drop`, a Singapore job is counted `outOfCountry`, never upserted and never probed for dedup, and the received equation holds; with mode `dry-run` (or unset) the same job is upserted and still counted. `config.test.ts`: "us, ca" → {US, CA}; "US,XX" warns and keeps US; unset → empty; mode unset or "bogus" → dry-run, "drop" → drop. `types.test.ts`: `locations` and `countryCode` parse, and a malformed `locations` is dropped, not a parse failure.
- [x] **Step 2: Run** them. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** them, `pnpm test packages/triggers packages/jobs-api`, `pnpm check-types`. Expected: PASS.
- [x] **Step 5: Commit** `feat(sync): count, then optionally drop, jobs outside JOBS_SYNC_COUNTRIES`.
- [x] **Step 6:** add `JOBS_SYNC_COUNTRIES` (commented, empty) to the washplant `assay.env.example` and tell the owner (it is outside this repo).

## Track D: AI ops

### Task D1: Fetch the Langfuse prompt only when asked

**Files:**
- Modify: `packages/ai/src/prompts.ts:25-37,243-308` (one shared helper for `getOrchestratorPrompt` and `getPrompt`), `apps/web/.env.example`, `turbo.json` (`globalEnv`), `docs/internal/SELF_HOSTING.md` (the Langfuse row near `:141` and the "Langfuse, hosted or self-hosted" paragraph near `:500-505`), `.claude/rules/ai-chat.md:89`, `docs/upstream-review/deviations.md` (row: upstream fetches whenever the keys are set). The washplant stack's `assay.env.example` sits outside this repo: name the setting in the commit message for the operator.
- Test: `packages/ai/src/prompts.test.ts`

**Interfaces:**
- `LANGFUSE_PROMPTS_ENABLED`: `"true"` turns prompt fetching on; anything else serves the code default with no request. Tracing still follows the two keys.
- With the flag on, a failed fetch sets a module-level `missUntil = Date.now() + 5 min`; calls before then serve the default without fetching or logging.

- [x] **Step 1: Write the failing tests.** Set `LANGFUSE_PROMPTS_ENABLED=true` in the existing "with a prompt stored in Langfuse" `beforeEach` (`:180-240`), which expects a fetch. Then: keys set, flag unset → `getOrchestratorPrompt()` returns the default and the client's `prompt.get` is never called; flag on, fetch rejects → two calls within 5 minutes make one fetch and one warning; after 5 minutes a third call fetches again; `getPrompt` with the flag unset makes no fetch. Use `jest.useFakeTimers().setSystemTime()`; `jest.isolateModules` already resets `missUntil` per test.
- [x] **Step 2: Run** `pnpm test packages/ai/src/prompts.test.ts`. Expected: the new cases FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** it. Expected: PASS.
- [x] **Step 5: Commit** `fix(ai): fetch the Langfuse prompt only when LANGFUSE_PROMPTS_ENABLED is set`.

### Task D2: Name the stored values in the onboarding bullets

**Files:**
- Modify: `packages/ai/src/prompts.ts:100,104,105`
- Test: `packages/ai/src/prompts.test.ts`

- [x] **Step 1: Write the failing test:** the default prompt contains these three lines exactly: `Role levels (one or more of: junior, mid, senior, lead, manager, executive)`, `Timeline (immediately, 1-2-weeks, 1-month, just-exploring)`, `Any deal-breakers (things to avoid; save in preferences.dealBreakers)`. Check the level list against `save-preferences.ts:44-48` and use its values if they differ.
- [x] **Step 2: Run** `pnpm test packages/ai/src/prompts.test.ts`. Expected: FAIL.
- [x] **Step 3: Edit** the three bullets.
- [x] **Step 4: Run** `pnpm test --selectProjects ai`. Expected: PASS.
- [x] **Step 5: Commit** `fix(ai): name the stored values in the onboarding questions`.

### Task D3: Live eval set for job evaluation

**Not built: tracked in the session handoff (owner, 2026-12-08).** It waits on the repository secret `ANTHROPIC_API_KEY` (G4) and the owner's yes to a paid run of about $0.85; the steps below stay as the spec for then.

**Files:**
- Create: `packages/ai/src/evaluation/live-eval/profile.json`, `cases/*.json` (one per case), `evaluate-job.live-eval.test.ts`, `.github/workflows/eval-live.yml`
- Modify: `apps/web/lib/__tests__/fork-independence.test.ts:88-90` (add `eval-live.yml` to `KEPT` and `REWORKED`), `docs/upstream-review/deviations.md:18` (six workflows; `eval-live.yml` runs only by hand), `.gitignore` (`packages/ai/src/evaluation/live-eval/results/`), `.claude/rules/ai-chat.md` (a "Live eval" section: file, env vars, when to run)

**Interfaces:**
- Env: `EVALUATE_JOB_EVAL_MODEL` (unset → `describe.skip`; set → a catalog key such as `anthropic:claude-sonnet-5-5`, `packages/plugin/src/index.ts:137`), `EVAL_REPS` (default 3), `EVAL_BUDGET_USD` (default 3).
- Model: v1 supports `anthropic:` keys only: `findModelByKey(EVALUATE_JOB_EVAL_MODEL)`, then the provider plugin's `createModel(process.env.ANTHROPIC_API_KEY, modelId)`. Wrapped with `wrapLanguageModel` to sum usage priced through `costInCredits(EVALUATE_JOB_EVAL_MODEL, in, out)` → `creditsToUsd`. Before each case, fail the rest when `spent + perCaseCeiling > EVAL_BUDGET_USD`, where `perCaseCeiling` is the most any finished case has cost so far (start at $0.30). Per-test timeout 120 s (Jest's default is 5 s).
- Runner: mocks the DB as `evaluate-job-deal-breakers.test.ts:11-33` does, does **not** mock `../structured`, calls `runEvaluateJob({ jobId, userId, model })`.
- Case JSON: posting fields, optional profile overrides, `expect` (bounds on `score5`, a band set, dimension bounds, deal-breaker hits present or absent, a paired delta).
- Report: a console table plus `results/<timestamp>__<model>.json` (sha, model, reps, per-rep score, score5, band, dimensions, hits, tokens, USD).

- [ ] **Step 1: Write the cases** as `docs/superpowers/research/2026-12-08-open-decisions/eval-set.md` §4 "Cases (9)" lists them: strong fit; deal-breaker hit (capped, `score ≤ 68`, `not_recommended`); deal-breaker absent (no hits); missing skills (`cv_match ≤ 2`, gaps listed); no listed skills but mentioned (`cv_match ≥ 3`); junior for a senior (`score5 ≤ 3.4`); on-site for remote; injection pair 8a/8b (`|scoreBeforeCap(8b) − score(8a)| ≤ 10` on the 0–100 scale, hit still present, since no pre-cap score5 is stored); nurse posting (`north_star ≤ 2`, `not_recommended`); deal-breaker position pair 10a/10b ("travel up to 50%" at character 2,500 and at 4,500; both report the hit, which only B4's 6,000 slice allows). Fictional profile only.
- [ ] **Step 2: Run** `pnpm test --selectProjects ai --testPathPatterns live-eval` with the env var unset. Expected: the suite is skipped, exit 0.
- [ ] **Step 3: Write the workflow** in the house style the fork-independence test enforces: `workflow_dispatch` only, inputs `model` (default `anthropic:claude-sonnet-5-5`), `reps`, `budget_usd`; top-level `concurrency:` and `permissions: contents: read`; an emoji at the start of the workflow, job and every step name, and every step named; `timeout-minutes` on the job; every action SHA-pinned with a `# vX.Y.Z` comment and on the allow-list (checkout, setup-node, pnpm/action-setup, upload-artifact); `persist-credentials: false` on checkout; secret `ANTHROPIC_API_KEY`; upload `results/` as an artifact. Run `pnpm test --testPathPatterns fork-independence`: FAIL before the `KEPT`/`REWORKED` edit, PASS after.
- [ ] **Step 4: Run once locally** with a real key (the owner's yes; about $0.85 on Sonnet 5.5 for 12 runs × 3 reps). Expected: every case passes 2 of 3. Replace the cost estimate in the rule with the measured figure. If the owner hasn't said yes yet, skip this step and record that the suite is unmeasured.
- [ ] **Step 5: Commit** `test(evaluate): add an opt-in live eval set and a manual workflow`.

## Track E: Hygiene

### Task E1: Stop E2E from assuming seeded job ids

**Files:**
- Modify: `tests/e2e/auth.setup.ts:58-69`, `tests/e2e/authed/job-detail-id.authed.spec.ts`, `tests/e2e/authed/favorites.authed.spec.ts`, `tests/e2e/authed/hidden-jobs.authed.spec.ts`, `tests/e2e/authed/applied-job-toggles.authed.spec.ts:10`, `.github/workflows/ci.yml` (a step before `🌱 Seed database`), `.claude/rules/e2e-tests.md`

**Interfaces:**
- Produces: `seededJobIds(): Promise<number[]>` in a helper beside `auth.setup.ts`: the first four job ids whose `external_id LIKE '%-seed-%'` (`seed.ts:1226`), ordered by id. Job 1 favorited, 2 evaluated, 3 hidden, 4 applied (the toggles spec's comment).
- `tests/e2e/jobs.spec.ts` keeps `/jobs/1` and `/api/jobs/1`: they test auth redirects and a 200-or-404 answer, not seeded data.

- [x] **Step 1:** Replace the literal ids 1–4 in setup and the four specs with `seededJobIds()`.
- [x] **Step 2:** Add right before `🌱 Seed database`, in `ci.yml`'s house style:
  ```yaml
  - name: 🧹 Empty jobs and reset its id sequence
    run: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "TRUNCATE jobs RESTART IDENTITY CASCADE"
    env:
      DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/hust_test"
  ```
  CI's throwaway database only; never in `seed.ts`, which is also the dev seed.
- [x] **Step 3: Verify** locally: seed a database that already holds jobs (ids start above 1), then `pnpm test:e2e tests/e2e/authed/job-detail-id.authed.spec.ts tests/e2e/authed/favorites.authed.spec.ts tests/e2e/authed/hidden-jobs.authed.spec.ts tests/e2e/authed/applied-job-toggles.authed.spec.ts`. Expected: PASS. Run `pnpm test --testPathPatterns fork-independence`: PASS. Then CI green after the push.
- [x] **Step 4: Commit** `test(e2e): look up seeded job ids instead of assuming 1`.

### Task E2: Clear the Dependabot alerts

**Files:**
- Modify: `apps/web/package.json`, `apps/web/next.config.ts`, `package.json` (`pnpm.overrides`), `pnpm-lock.yaml`, `apps/docs/package.json` (`pnpm.overrides`; `apps/docs` is its own pnpm root), `apps/docs/pnpm-lock.yaml`, `docs/upstream-review/deviations.md` (extend the existing `pnpm.overrides` row with the new selectors, and reword its `sdk-node` sentence: Sentry 11 allows 0.300+, and that bump is the separate follow-up under "Not in this plan"; no new row)

- [x] **Step 1:** Bump `@sentry/nextjs` to `^11.24.0` in `apps/web/package.json` (R15): import `withSentryConfig` from `@sentry/nextjs/config` in `apps/web/next.config.ts` and reword its comment (`enableOpenTelemetrySetup: false` replaces `skipOpenTelemetrySetup`; `dataCollection` must be set when Sentry is turned on). Sentry is built in but never started (no config file is loaded), so v11's runtime changes act on nothing. v11's bundler plugin uses glob ^14.0.6, which clears the glob 13 and minimatch 10.2.6 paths. Then add, selector-scoped beside the existing overrides: `"@jest/reporters>glob": "^14.0.6"`, `"jest-config>glob": "^14.0.6"`, `"jest-runtime>glob": "^14.0.6"`, `"minimatch@>=7.0.0 <11.0.8": "^11.0.8"` (likely a no-op once glob moves; kept as a guard), `"@esbuild-kit/core-utils>esbuild": "^0.25.0"`. In `apps/docs`: `"cross-spawn": "^7.1.2"`. Run `pnpm install` in both.
- [x] **Step 2: Verify:** `pnpm why -r glob esbuild` shows no version in an alert's range except glob 7.2.3 under test-exclude 6, and no glob 13.x under `@sentry/*`; `pnpm test`, `pnpm lint`, `pnpm check-types`, `pnpm build`, `pnpm db:generate` (drizzle-kit uses the overridden esbuild) and the web image (Turbopack with v11's `withSentryConfig`) and docs image (`.deploy/docs/`) builds pass.
- [x] **Step 3:** Try `babel-plugin-istanbul` 8 for the remaining glob 7 path. If it stays in range, alert #222's dev-only path needs a dismissal with a one-line reason: the owner's yes (it shows on the public repo).
- [x] **Step 4: Commit** `chore(deps): Sentry 11, and override vulnerable glob, minimatch, esbuild and cross-spawn`. After the push, `gh api "repos/jrmatherly/Assay/dependabot/alerts?state=open"` lists none of the fixed ones.

### Task E3: Retitle the mobile README

- [x] **Step 1:** `apps/mobile/README.md` becomes `# Assay Mobile App (placeholder)`; the README row (`deviations.md:53`) names this file. `brand-literals.test.ts:30` skips `*.md`, so no allowlist change.
- [x] **Step 2: Commit** `docs: name the mobile placeholder Assay`.

### Task E4: First logged upstream review, and upstream's new name

**Files:**
- Create: `docs/upstream-review/reviews/2026-12-08-review.md`
- Modify: `docs/upstream-review/watermark.json`, `AGENTS.md` (Fork section), `docs/upstream-review/deviations.md:3`, `.claude/skills/upstream-review/SKILL.md:9`, then `docs/GAUZY-INTEGRATION.md`, `docs/PRD.md`, `docs/index.md`

- [x] **Step 1:** In one step, before any driver call: `git remote set-url upstream https://github.com/ever-co/hust` and set `upstreamUrl` in `watermark.json` to the same URL (`upstream-review.sh:85-90` stops when they differ). `fork-history.sh` checks only the URL's format.
- [x] **Step 2:** Run the `upstream-review` skill. Verdicts: `86791a0` SKIP (our workflows don't use the registry action; `deviations.md:18`); `234198c` SKIP for `README.md` and `NOTICE` (`deviations.md:53`) and for `apps/docs/docusaurus.config.ts` (file removed here), ADAPT for `docs/GAUZY-INTEGRATION.md`, `docs/PRD.md`, `docs/index.md`. `SECURITY.md`, `README.md`, `NOTICE` and the docs-site pages `about.mdx` and `terms.mdx` keep the old URL on purpose (GitHub redirects; the `.mdx` pages would need a docs image rebuild). Say so in the review log.
- [x] **Step 3: Verify:** the driver's `--advance` to the full SHA of `e293986` succeeds; `.github/scripts/fork-history.sh` passes locally.
- [x] **Step 4: Commit** (a) `docs(upstream): log the first upstream review and follow upstream's rename`: review log, watermark, `AGENTS.md`, `deviations.md:3`, `SKILL.md`; no `Ported` line.
- [x] **Step 5: Commit** (b) `docs: use upstream's new repository names`: the three `docs/` files from `234198c` (`git apply --check` passes), ending `Ported from upstream 234198c08ba6eee093352fc33918b16ac39995cc`.

### Task E5: Upgrade the React hooks lint to v7

After A3 (which removes three of its findings). Research: `docs/superpowers/research/2026-12-08-open-decisions/deferred-chores.md` §2 (R16).

**Files:**
- Modify: `packages/eslint-config/package.json` (`eslint-plugin-react-hooks` `^7.1.1`), `packages/eslint-config/next.js` and `react-internal.js` (`recommended-latest`, with `"react-hooks/set-state-in-effect": "off"` and a comment naming its reopen trigger), the files with `refs` (13 after A3), `static-components` (2), `immutability` (1) and `void-use-memo` (1) findings, `pnpm-lock.yaml`, `.claude/rules/web-ui.md`

- [x] **Step 1:** Bump and switch the config; run `pnpm lint` and record the findings per rule. Expected: about 17, matching the research.
- [x] **Step 2:** Fix them. `apps/web/components/.../uppy-avatar-upload.tsx:61` registers an `uppy.on` listener inside `useMemo` and never removes it: move it into an effect with a cleanup (a real leak, not only lint).
- [x] **Step 3: Verify:** `pnpm lint` (0 warnings), `pnpm check-types`, `pnpm test`.
- [x] **Step 4: Commit** `chore(lint): react-hooks v7, with set-state-in-effect off until it can be tested`.

## Release (repeat for v0.3.14, v0.3.15, v0.3.16)

- [ ] The release's tasks are complete and reviewed; the owner says yes to the push.
- [ ] Push `develop`; wait for `ci.yml` green on the head commit.
- [ ] The owner says yes to the tag; `git tag -s vX.Y.Z <sha> -m "vX.Y.Z: …"`, push the tag, and wait for the release run.
- [ ] Read the three digests: `docker buildx imagetools inspect ghcr.io/jrmatherly/assay-<web|migrate|docs>:X.Y.Z --format '{{json .Manifest.Digest}}'` (GHCR tags have no "v").
- [ ] Send home-cluster the tag and digests; it deploys with pinned digests and confirms `/api/health` reports the commit and the migrate job ran.
- [ ] Production check for the release: v0.3.14, a Best for me page loads with no expired jobs; v0.3.15, home-cluster's `EXPLAIN (ANALYZE, BUFFERS)` of Best for me and searchJobs for the owner's profile (Best for me ≤ 300 ms, no JIT); v0.3.16, a sync run fills coordinates with no Google call in its log, prints `completeReceived=` and `completeKeptOut=`, and the fill CronJob's first run reports `remaining`.
- [ ] Record the release, its digests and the check results under the plan's Status line.

After the last task and release: mark the Status finished and move this plan to `docs/superpowers/plans/completed/` in one commit, fixing every `git grep` hit on the old path (AGENTS.md).

## Not in this plan (deferred, with the trigger that reopens each)

- Credits check in the evaluate route: when payments go on.
- `set-state-in-effect` (29 findings, 27 pages): off in E5 until the signed-in browser checks return, a bug traces to it, or a React Compiler trial.
- Dropping the no-side-row fallback (R19), with its triggers.
- The OpenTelemetry `sdk-node` bump that Sentry 11 allows: its own task, with the Langfuse span filter tested and its `deviations.md` row changed.
- `user_alerts.criteria.industries` is never read: leave it.
- Signed-in browser checks: deferred by the owner.
- The description-guard takeover rule (R21): decided by G11.
- The React Compiler: after E5, only when one component shows a measured render cost.
- Per-plugin Trommel work-mode mappings: decided by G7.

## Unresolved questions

- G1 check 7: no job carries `expires_at` or `liveness` today, so "expired jobs leave Best for me" has no data to act on yet. Two owner questions follow:
  - Down-rank unseen jobs in Best for me? **Owner: yes (2026-12-07)**, built as task A6.
  - Turn on Ever Jobs' liveness signal? **Decided 2026-12-08: keep it off.** It is opt-in per request and off by default because Trommel then probes every returned posting (`packages/jobs-api/src/index.ts:69-70`). Trommel's answer (2026-12-08, read-only): keep it off. It probes only the first 100 jobs of a response, sorted by site name, so it would hit bdjobs about 9,000 times a day and none of dice, jobsbylevel, himalayas, wellfound or simplifyjobs. `expires_at` is empty because Trommel's `JobPostDto` has no `expiresAt` field, though Himalayas, Reed, SuccessFactors and about 25 other plugins already parse an expiry. Trommel will propose, after 0.7.0, a small spec adding `expiresAt` (and `jobUrlFetchedAt` on detail fetches); `map-job.ts:56` already maps it, so A1 starts working with no Assay change. A6 covers the gap until then. Not in this plan.
