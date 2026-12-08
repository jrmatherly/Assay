# Open Decisions Follow-Through Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Planned 2026-12-07 (EST), reviewed by three independent passes (tracks A–B, tracks C–E, structure) and revised. Not started: execution is approved (subagent-driven), G1 and G2 are done, so no task waits on a gate; G5 and the release gates remain.

**Goal:** Close the handoff's open items 3–15 by building the decisions below, each proven by its own failing-then-passing test.

**Architecture:** Five tracks (A Best for me, B skills, C job data and sync, D AI ops, E hygiene), independent in logic. Every task is one commit made directly on `develop` (no track branches), one task at a time in the order of the dependency table: several tasks share `docs/upstream-review/deviations.md`, the rules files, `match-profile.ts` and the utils index, and C2 edits select lists that Tracks A and B also edit. Decisions are numbered R1–R13 so they don't clash with task ids. Production checks and owner-only steps are gates (G1–G7), not tasks.

**Tech Stack:** Next.js 16 / React 19.2 (`apps/web`), Drizzle on Postgres 18 (`packages/db`), Trigger.dev and k8s CronJobs (`packages/triggers`, home-cluster), AI SDK v6 (`packages/ai`), Jest 30, Playwright, pnpm 10.

**Spec:** this file's "Decisions" section. Research behind each decision, with file:line evidence, is in `docs/superpowers/research/2026-12-08-open-decisions/`: `best-for-me.md`, `skill-synonyms.md`, `job-data.md`, `ops.md`, `eval-set.md`, plus `prod-checks.sql.md` (read-only production queries sent to home-cluster). Production results stay local in `private/research-2026-12-08/prod-results.md` until summarized here.

## Decisions (owner-approved 2026-12-07: "proceed with the recommendations as our decisions")

Owner calls made directly:
- **Expired jobs in Best for me: no.** Expired means `liveness = 'expired'` or `expires_at < now`, the rule `computeFreshness` already uses. Already-evaluated expired jobs drop out too; their `evaluations` rows stay.
- **Signed-in browser checks:** deferred. Not in this plan.

Taken from the research:

| Decision | Item | What we do |
| --- | --- | --- |
| R1 | Skill synonyms (handoff item 3) | Hand-written equivalence groups applied at lookup time in `skillAliases`. No taxonomy, no `job_search_terms` rebuild. `COMPOUND_SKILLS` stops evaluations, cover letters and interview prep (`jobSkillMatches`) counting `React` for a listed `React Native` or `Snowflake` for `Snowflake Schema`; search and Best for me still match those through the search terms until the deferred tokenizer change. `TEXT_UNSAFE_KEYS = {net, node, rest, glue, athena}` never match prose. `spark` keeps matching prose, as it does today. `.NET` group is `[".NET", "dotnet"]`; `.NET Core`, `.NET Framework` and `ASP.NET` stay covered by the word-subset rule for listed skills, and `.NET` gets them as one-way aliases (an ASP.NET user does not match every `.NET` job). OAuth group is `["OAuth", "OAuth2", "OAuth 2.0"]` (OAuth 1 is obsolete). React vs "React Native" in prose and in search terms stays wrong (needs a tokenizer change and rebuild): deferred. Search, the v1 API and alerts look up all alias keys in one `skill_keys &&` probe, so the query doesn't grow with the alias count. |
| R2 | Best for me minors (item 10) | Fix all six. Token order: peek both limits, consume `min`. Skip jobs whose evaluation failed today. Credits check deferred until payments are on. One reload contract fixes the Load more race, the late `isScored` and the 15 s toasts; a failed background reload ends the run, no toast. Refs-in-render fixed in the two Best for me files only; the repo-wide react-hooks v7 bump is a separate chore. Location: whole-word match with US and UK aliases only. Headline title: partial credit by share of words; target roles stay all-words. |
| R3 | Escaped titles (item 6) | Decode entities at ingest in Assay for title, company, industry, department, team and location parts. Never descriptions (Markdown decodes them on render). Trommel decodes in `normalizeJobPost` as its own spec (sent to the Trommel session). No SQL `replace()` backfill; rows seen again fix themselves. |
| R4 | Industry (item 7) | No action. Only Jobicy and BDJobs still supply it and nothing ranks on it. |
| R5 | Work mode coverage (item 8) | No Assay code. Delete refused-source rows (G5), take Trommel 0.7.0, then re-measure with prod check 4. Per-plugin Trommel mappings only where that query shows volume. |
| R6 | Phase H items | (a) Schedule the fill daily. (b) Badge rows unseen for 14 days as "Not seen recently"; never hide them, and list them after live ones in Best for me (task A6, owner decision after G1 check 7). One-off delete of refused-source rows: LinkedIn and the six small feeds after G5, BuiltIn only after Trommel 0.7.0 deploys. (c) SmartRecruiters robots lines: docs only. (d) Pin `BASE_INPUT`'s keys with a test. (e) Evaluation's "description mentions" line reads the full description; the prompt slice stays 3,000. Job alerts match listed skills only, normalized and with synonyms, not description mentions. |
| R7 | Langfuse prompt (item 4) | Do not publish the prompt. Fetch it only when `LANGFUSE_PROMPTS_ENABLED=true` (off by default). When on, remember a failed fetch for 5 minutes. Fix three onboarding bullets in `prompts.ts`. |
| R8 | Live eval set (item 12) | 10 synthetic runs (9 cases, one paired) against a real model, opt-in Jest file, manual `workflow_dispatch` workflow on Sonnet 5.5 with the `ANTHROPIC_API_KEY` secret. A case passes when 2 of 3 reps pass. No schedule, no baseline file, no LLM judge in v1. |
| R9 | Geocoding (item 13) | The handoff's "stays off until restart" was wrong: the block lasts 1 h and renews while the quota stays exhausted. Block until the next midnight Pacific on `OVER_DAILY_LIMIT` or on a quota answer right after a block ends. Log the stop reason in the run summary. Owner sets a requests-per-day cap in Google Cloud (G3). The 30-day coordinate-caching term is deferred and flagged. |
| R10 | `apps/mobile/README.md` (item 13) | Retitle to "Assay Mobile App (placeholder)"; extend the README row in `deviations.md`. |
| R11 | E2E ids (item 9) | Look the seeded ids up in `auth.setup.ts` and share them; add a CI-only `TRUNCATE jobs RESTART IDENTITY CASCADE` step before `db:seed`. Never in `seed.ts`. |
| R12 | Dependabot (item 15) | Scoped pnpm overrides for glob, minimatch, esbuild and docs' cross-spawn. Dismiss the glob 7 path under test-exclude 6 as dev-only if `babel-plugin-istanbul` 8 doesn't clear it. `@sentry/nextjs` 11 is a later, separate bump. |
| R13 | Upstream review (item 14) | First logged review: skip `86791a0`, skip/adapt `234198c` per file, advance the watermark to `e293986`. Point the fork at upstream's new name `ever-co/hust`. |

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
- [x] **G2 Geocoder log check** (same request): does "Google answered OVER_QUERY_LIMIT" repeat about hourly? Yes confirms R9's diagnosis; no means find the other cause before C5. **Result (home-cluster, 2026-12-08 02:40 UTC, 30-day log store):** 42 refusals in 48 hours, every 71–79 minutes within a pod, plus the first geocoding sync after each restart. R9 confirmed; C5 may start.
- [ ] **G3 Owner: Google Cloud console.** Read the Geocoding requests-per-day cap and the month-to-date count; set a daily cap (about 330/day stays in the 10,000/month free tier). Keyword runs alone can make 96 × 100 = 9,600 calls a day. If no cap is set before v0.3.16, home-cluster sets `JOBS_SYNC_KEYWORD_GEOCODE_MAX_CALLS=3` in production instead (about 290 calls a day). Blocks the v0.3.16 tag.
- [ ] **G4 Owner: add repo secret `ANTHROPIC_API_KEY`** to `jrmatherly/Assay`. Blocks only running D3's workflow, not merging it.
- [ ] **G5 Owner yes: one-off delete of refused-source rows** (Trommel F14: LinkedIn about 4,323, BuiltIn about 3,453, and about 326 from six small feeds). Check 5 names the six feeds (sites whose last write is on or before 2026-12-06 02:10 UTC, when Trommel began respecting robots.txt); list them here before deleting. Delete only rows nothing references (the `cleanup.ts` guards: applications, user_jobs, evaluations, agent_instances, email_messages); report and keep the rest. Before deleting, home-cluster exports the selected rows to its private notes and confirms the latest database backup time. LinkedIn and the six feeds after the owner's yes; BuiltIn only after Trommel 0.7.0 deploys. Executed by home-cluster, deleting side rows in the same transaction. G1 check 5 found no row unseen for 14 days (the refused rows were last written 2026-12-06 02:02 UTC), so select by site instead: rows of `linkedin`, `builtin` and the six feeds whose `updated_at` is on or before 2026-12-06 02:10 UTC. Recount them with the reference columns right before deleting.
- [ ] **G6 Owner yes per push and per release tag** (standing rule; one yes never covers the next). The owner's go to execute this plan (2026-12-07) covers the local per-task commits. Tag only after `ci.yml` is green on the commit.
- [ ] **G7 Work-mode re-measure (R5):** a week after Trommel 0.7.0 deploys, home-cluster reruns check 4; per-plugin Trommel mappings are requested only for sites it shows with volume.

## Global Constraints

- pnpm only. Tests: `pnpm test <flags> <path>`, never `pnpm test -- …` (pnpm 10 passes the `--` on and jest then reads every later flag as a path pattern). Opt-in integration suites need their env var (`BEST_FOR_ME_IT_DATABASE_URL`, `JOBS_SYNC_IT_DATABASE_URL`, ...) and `pnpm test --runInBand <path>`. Local Postgres: container `assay-it-pg`, port 55450.
- Read the matching `.claude/rules/*.md` file before touching an area (table in `AGENTS.md`), and update its bullet when a task changes a rule it states.
- Best for me stays within 250–300 ms; measure on `perf_test` with the timing harness in the handoff before and after A4, A5 and B1.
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

## Dependency graph and landing order

Independent tracks branch from `develop`; within a track, tasks land in order.

| Task | Depends on | Files it may touch |
| --- | --- | --- |
| A1 expired jobs | — (G1 check 7 informs, does not block) | `packages/db/src/skill-sql.ts`, `packages/db/src/index.ts`, `apps/web/lib/best-for-me.ts`, its integration test, `.claude/rules/web-ui.md` |
| A2 token order and failed-today skip | — | evaluate route, `packages/ai/src/rate-limit.ts`, `apps/web/lib/best-for-me.ts` (`excludeIds`), route test, `.claude/rules/ai-chat.md` |
| A3 reload contract | — | `apps/web/app/(dashboard)/jobs/page.tsx`, `apps/web/lib/auto-evaluate.ts`, `apps/web/hooks/use-auto-evaluate.ts`, `apps/web/lib/job-list.ts`, `auto-evaluate.test.ts`, `.claude/rules/web-ui.md` |
| A4 location whole-word | G1 check 8 (done) | `apps/web/lib/best-for-me.ts`, `apps/web/lib/match-profile.ts`, `packages/db/src/helpers.ts`, tests, `.claude/rules/web-ui.md` |
| A5 headline partial credit | A4 (same function) | `apps/web/lib/best-for-me.ts`, tests, `.claude/rules/web-ui.md` |
| A6 unseen jobs last | C2 | `apps/web/lib/best-for-me.ts`, its integration test, `.claude/rules/web-ui.md`, `deviations.md` |
| B1 synonyms | G1 check 9 (done) | `packages/utils/src/skill-synonyms.ts` (new), `skill-terms.ts`, `packages/utils/src/index.ts`, `packages/db/src/skill-sql.ts`, `packages/ai/src/tools/search-jobs.ts`, `apps/web/app/api/v1/jobs/route.ts`, tests, rules, `deviations.md` |
| B2 alert skills | B1 | `packages/triggers/src/work/job-alerts.ts`, its test, `fill-search-terms.integration.test.ts` |
| B3 overlap line full text | — | `packages/ai/src/tools/evaluate-job.ts`, `evaluate-job-skills.test.ts` |
| C1 entity decode | — | `packages/utils/src/html-entities.ts` (new), `packages/triggers/src/map-job.ts`, tests |
| C2 unseen badge | A5, B1 (shared select lists), G1 check 4 (done) | `apps/web/lib/freshness.ts`, `apply-caution.ts`, `job-card.tsx`, `apps/web/app/api/v1/jobs/route.ts`, `apps/web/lib/best-for-me.ts`, `packages/ai/src/tools/search-jobs.ts`, tests |
| C3 scheduled fill | — | `packages/triggers/src/cron-endpoints.ts`, `packages/triggers/src/fill-search-terms.ts` (new), `index.ts`, the fill route's comment, `tasks.test.ts`, `docs/internal/CRON_ENDPOINTS.md`, `.claude/rules/jobs-sync.md`; home-cluster CronJob (outside this repo) |
| C4 sync pins and docs | — | `packages/triggers/src/ingest/config.test.ts`, `docs/internal/CRON_ENDPOINTS.md`, `.claude/rules/jobs-sync.md` |
| C5 geocoder block | G2 (done) | `packages/triggers/src/ingest/geocoder.ts`, `run-sync.ts`, tests |
| D1 Langfuse flag | — | `packages/ai/src/prompts.ts`, `prompts.test.ts`, `apps/web/.env.example`, `turbo.json`, `docs/internal/SELF_HOSTING.md`, rules, `deviations.md` |
| D2 onboarding bullets | D1 (same file) | `packages/ai/src/prompts.ts`, `prompts.test.ts` |
| D3 live eval set | B3 (same evaluator; avoids rebasing case 5) | `packages/ai/src/evaluation/live-eval/` (new), `.github/workflows/eval-live.yml` (new), `fork-independence.test.ts`, `deviations.md`, `.gitignore`, `.claude/rules/ai-chat.md` |
| E1 e2e ids | — | `tests/e2e/auth.setup.ts`, four specs, `.github/workflows/ci.yml`, `.claude/rules/e2e-tests.md` |
| E2 overrides | — | `package.json`, `pnpm-lock.yaml`, `apps/docs/package.json`, `apps/docs/pnpm-lock.yaml`, `deviations.md` |
| E3 mobile README | — | `apps/mobile/README.md`, `deviations.md` |
| E4 upstream review | — | `docs/upstream-review/`, `AGENTS.md`, `.claude/skills/upstream-review/SKILL.md`, three `docs/*.md` files, git remote (two commits) |

Releases (each tag needs G6): **v0.3.14** A1–A3, B3, D1, D2. **v0.3.15** A4, A5, B1, B2 (ranking changes; production `EXPLAIN (ANALYZE, BUFFERS)` of Best for me after deploy). **v0.3.16** C1, C2, A6, C3, C5, E2 (G3 must be done). C4, D3, E1, E3 and E4 change tests, CI or docs only and need no release. Each release follows the "Release" section below.

---

## Track A: Best for me

### Task A1: Leave expired jobs out of Best for me

**Files:**
- Modify: `packages/db/src/skill-sql.ts` (it already holds the shared `jobs` SQL helpers) and its export in `packages/db/src/index.ts`, `apps/web/lib/best-for-me.ts:24-32` (`where`), `.claude/rules/web-ui.md` (Best for me bullet: "hidden and expired jobs are left out"), `docs/upstream-review/deviations.md` (new row: Best for me leaves out expired jobs)
- Test: `apps/web/lib/__tests__/best-for-me.integration.test.ts`

**Interfaces:**
- Produces: `jobNotExpired(now: Date): SQL`, built from drizzle operators as `cleanup.ts:160-161` does, so `now` binds through the column encoder (`expires_at` is `timestamp` without time zone): `and(or(isNull(jobs.liveness), ne(jobs.liveness, "expired")), or(isNull(jobs.expiresAt), gte(jobs.expiresAt, now)))`. Exported from `@ever-hust/db`.
- Daily cleanup already deletes date-expired jobs nothing references (`cleanup.ts:21`), so A1 mostly removes evaluated jobs and `liveness = 'expired'` rows.

- [ ] **Step 1: Write the failing tests** in the integration file:
  - "leaves out expired jobs": insert jobs with `liveness='expired'`; `expires_at` yesterday; a scored job (evaluation row, high fit) with `expires_at` yesterday; `liveness='uncertain'`; `expires_at` tomorrow. Assert `rows` ids and `total` hold only the last two. Unit-test `jobNotExpired` too: a job whose `expires_at` equals the `now` passed in is kept.
  - "does not pick an expired job to evaluate": `selectBestForMe(user, { limit: 5, offset: 0, unscoredOnly: true })` excludes an unscored expired job.
  - The existing "Berlin, Germany" and seeded cases still pass.
- [ ] **Step 2: Run** `BEST_FOR_ME_IT_DATABASE_URL=<hust_test url> pnpm test --runInBand apps/web/lib/__tests__/best-for-me.integration.test.ts`. Expected: both new cases FAIL (expired rows returned).
- [ ] **Step 3: Implement** `jobNotExpired` and add `jobNotExpired(new Date())` to `selectBestForMe`'s `where` (covers the page, the count and `unscoredOnly`).
- [ ] **Step 4: Run** the same command plus `pnpm test apps/web/lib/__tests__/best-for-me.test.ts`. Expected: PASS. Time the harness on `perf_test`: page median within 10% of before. Run `pnpm test:e2e tests/e2e/authed/recommended.authed.spec.ts` (the seed marks every 11th job expired): PASS.
- [ ] **Step 5: Commit** `feat(best-for-me): leave expired jobs out`.

### Task A2: Spend automatic-evaluation tokens only on jobs that start

**Files:**
- Modify: `packages/ai/src/rate-limit.ts` (export two peeks), its re-export from `@ever-hust/ai`, `apps/web/app/api/user/recommended-jobs/evaluate/route.ts:40-55`, `apps/web/lib/best-for-me.ts` (accept `excludeIds`), `.claude/rules/ai-chat.md:37` (the limits are peeked, then `min(rows, auto, free)` of each consumed; jobs that failed today are skipped per pod; it is a module `Map`, not a `Set`)
- Test: `apps/web/lib/__tests__/recommended-jobs-evaluate-route.test.ts`

**Interfaces:**
- Produces: `peekAutoEvaluationLimit(userId: string)` and `peekEvaluationLimit(userId: string)`, each returning the private `peekRateLimit`'s `{ used, remaining, limit }`; `selectBestForMe(userId, { …, excludeIds?: number[] })`.
- Failed-today memory: a module-level `Map<string, { ids: Set<number>; until: number }>` in the route, mark it `shortcut:` like `inFlight` (per pod). Filled from the rejection's `cronDetails`, read by shape as `packages/triggers/src/work/errors.ts:4-6` requires (never `instanceof`): `failed[].jobId`, plus `interrupted[].jobId` where `status === "aborted"`. An entry lasts 24 hours, matching the limits' sliding windows.

- [ ] **Step 1: Write the failing tests.** First add `peekEvaluationLimit` and `peekAutoEvaluationLimit` to the test's `@ever-hust/ai` mock, driven by the same counters as `allow(n)` (a peek returns the remaining count without decrementing). Then:
  - "spends no automatic token past the daily limit": free user, free limit `allow(0)`, auto `allow(20)` → response `reason: "limit"`, auto tokens taken `0`.
  - "takes as many automatic tokens as jobs it starts": free `allow(2)`, 5 rows → `jobIds.length === 2`, auto tokens taken `2`.
  - "skips a job that failed today": the first POST's `runBatchEvaluate` rejects with `Object.assign(new Error("partial"), { cronStatus: 500, cronDetails: { failed: [{ jobId: 9, error: "x" }], interrupted: [] } })`; after it settles, the second POST calls `selectBestForMe` with `excludeIds` containing 9.
- [ ] **Step 2: Run** `pnpm test apps/web/lib/__tests__/recommended-jobs-evaluate-route.test.ts`. Expected: the 3 new cases FAIL.
- [ ] **Step 3: Implement:** `n = min(rows.length, autoRemaining, paid ? Infinity : freeRemaining)`; `n === 0` answers `limit` having consumed nothing; otherwise consume `n` of each, keeping the per-job `break` as the guard against a concurrent chat spend. Pass `excludeIds` only when the set is non-empty, so the existing exact-call assertion (line 61) holds.
- [ ] **Step 4: Run** the test file. Expected: PASS, existing cases unchanged.
- [ ] **Step 5: Commit** `fix(best-for-me): spend evaluation tokens only on jobs that start, and skip today's failures`.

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

- [ ] **Step 1: Write the failing tests:**
  - `shouldApplyReload`: "drops a reload that lands after Load more" (`pageAtStart: 1, pageNow: 2, loadMorePending: false` → `false`); "skips a reload while Load more is pending" (`loadMorePending: true` → `false`); page 1, not pending → `true`.
  - "checks the reload's own rows": `onProgress` resolves with rows where both ids have a `fitBand` → `onProgress` called once, notes `["Scoring your top 2 jobs…", null]`.
  - "stops after a reload dropped by Load more": `onProgress` resolves `null` with the page past 1 → called once, last note `null`.
  - "stops after a failed reload": `onProgress` rejects → called once, last note `null`, `runAutoEvaluate` resolves without throwing.
  - Keep "stops after 12 polls".
- [ ] **Step 2: Run** `pnpm test apps/web/lib/__tests__/auto-evaluate.test.ts`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement.** `use-auto-evaluate.ts` reads its callbacks through `useEffectEvent` (React 19.2) instead of assigning `callbacks.current` during render; `page.tsx` moves the `jobsRef`/`hiddenRef` writes into `useLayoutEffect`.
- [ ] **Step 4: Run** the test file and `pnpm lint`. Expected: PASS. One-off check: the two files show no `react-hooks/refs` finding under react-hooks v7 in a scratch install outside the repo (do not commit the bump).
- [ ] **Step 5: Commit** `fix(best-for-me): one reload path for Load more and the scoring poll`.

### Task A4: Match preferred locations as whole words

G1 check 8 is done; the two groups stand.

**Files:**
- Modify: `apps/web/lib/best-for-me.ts:218-222`, `apps/web/lib/match-profile.ts:76-80`, `packages/db/src/helpers.ts` (a regex-escape helper beside `escapeIlike`), `.claude/rules/web-ui.md:31` ("location 10: a whole-word match of a preferred location part, US and UK spellings grouped")
- Test: `apps/web/lib/__tests__/best-for-me.integration.test.ts`, `apps/web/lib/__tests__/match-profile.test.ts`

**Interfaces:**
- Produces: `LOCATION_ALIASES: readonly (readonly string[])[]` in `match-profile.ts` with exactly two groups, `["US", "USA", "United States"]` and `["UK", "GB", "United Kingdom"]`, plus any spelling of those two countries that G1 check 8 shows (for example "United States of America"). Lookup is case-insensitive ("usa", "Us"). `matchProfile` expands a location part found in a group to the whole group, then applies its existing `.slice(0, 20)`.
- Each location matches with `~*` against city, state and country as `(^|[^[:alnum:]])<escaped>($|[^[:alnum:]])` (not `\m…\M`, which misses a part ending in punctuation such as "Washington D.C.").

- [ ] **Step 1: Write the failing tests:**
  - Integration "a location matches whole words": preference "US"; jobs at "Austin, UK" (0 location points), "Austin, USA" (10), "Remote, United States" (10). "Washington D.C." matches the preference "Washington D.C.".
  - Unit: `matchProfile` with location "us" yields the three US spellings.
- [ ] **Step 2: Run** `pnpm test apps/web/lib/__tests__/match-profile.test.ts` and the integration command from A1. Expected: FAIL ("Austin, UK" scores 10).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both tests (PASS; the existing "Berlin, Germany" case still passes) and the `perf_test` harness. Expected: page median ≤ before + 10 ms.
- [ ] **Step 5: Commit** `fix(best-for-me): match preferred locations as whole words`.

### Task A5: Give the headline title partial credit

**Files:**
- Modify: `apps/web/lib/best-for-me.ts:42-46,204-206,240-269` (`profileMatchScore`, `titleHitsTable`), `.claude/rules/web-ui.md:31` ("else `round(35 × headline lexemes the title holds / headline lexemes)`"), `docs/upstream-review/deviations.md` (the Best for me title-signal row)
- Test: `apps/web/lib/__tests__/best-for-me.integration.test.ts`, `apps/web/lib/__tests__/best-for-me.test.ts`

**Interfaces:**
- Headline lexemes: `select distinct unnest(tsvector_to_array(to_tsvector('english', <headline>)))`; `n` is their count. Each probe: `to_tsvector('english', title) @@ to_tsquery('simple', quote_literal(lexeme))` (the lexeme is already stemmed; `'simple'` stops a second stemming), so it still uses `jobs_title_search_idx`. `title_hit` becomes `(id, points)` with `points = round(35 * hits::numeric / n)::int` (integer division would give 17, not 18).
- Target roles keep all-words and 35 points. `profileMatchScore`'s title parameter becomes the points SQL (`coalesce(title_hit.points, 0)`) instead of a boolean.

- [ ] **Step 1: Write the failing tests:**
  - Integration "a headline earns title points by the share of its words": headline "Software Engineer", no target roles; titles "Software Engineer" (35), "Support Engineer" (18), "Accountant" (0). The existing "Go engineer" vs "Senior Go Engineer" case stays 35.
  - `best-for-me.test.ts`: replace the assertion at lines 85-92 with "titleHitsTable repeats the index expression for each lexeme probe" (the SQL holds `to_tsvector('english', "jobs"."title") @@ to_tsquery('simple'`).
- [ ] **Step 2: Run** both files. Expected: FAIL ("Support Engineer" gets 35).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both tests (PASS) and the `perf_test` harness. Expected: page median ≤ 150 ms (≈110 ms today).
- [ ] **Step 5: Commit** `fix(best-for-me): score a headline by the share of its words a title holds`.

### Task A6: List jobs no sync has seen for 14 days after live ones

Owner decision 2026-12-07, after G1 check 7 showed no expiry data in production. Lands after C2 (it reuses C2's threshold).

**Files:**
- Modify: `apps/web/lib/best-for-me.ts:66-75` (`orderBy`), `.claude/rules/web-ui.md` (Best for me bullet: unseen jobs sort after live ones), `docs/upstream-review/deviations.md` (the A1 row: and unseen jobs sort last)
- Test: `apps/web/lib/__tests__/best-for-me.integration.test.ts`

**Interfaces:**
- Consumes: `UNSEEN_DAYS` (C2, `apps/web/lib/freshness.ts`).
- The ranking's first sort key becomes `(jobs.updated_at < now - UNSEEN_DAYS) asc` (false first), before `fit_score desc nulls last`; `now` is passed in as a parameter, as A1 does. Down-ranked, never hidden: the count and `unscoredOnly` don't change.

- [ ] **Step 1: Write the failing test** "lists unseen jobs after live ones": a scored job (high fit) last seen 15 days ago and an unscored job seen today → the unscored job comes first, both are in `rows`, `total` is 2.
- [ ] **Step 2: Run** the integration command from A1. Expected: FAIL (the scored job is first).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it and `pnpm test apps/web/lib/__tests__/best-for-me.test.ts` (PASS), and the `perf_test` harness: page median within 10% of before.
- [ ] **Step 5: Commit** `feat(best-for-me): list jobs no sync has seen for 14 days after live ones`.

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
  - `TEXT_UNSAFE_KEYS: ReadonlySet<string>` = `net, node, rest, glue, athena, word`.
  - These stay in `@ever-hust/utils`; `@ever-hust/db` must not import utils.
- Produces in `@ever-hust/db`: `jobListsAnySkillKey(keys: string[]): SQL`, one `skill_keys && ${sql.param(keys)}::text[]` probe (GIN supports `&&`). `skillsCondition`, `/api/v1/jobs` and B2 use it once for all alias keys, so the OR doesn't grow with the alias count (per-skill subqueries once pushed searchJobs past the JIT threshold, `.claude/rules/ai-chat.md:47`).
- `textTermsOf` returns null for a `TEXT_UNSAFE_KEYS` key. `jobSkillMatches`'s word-subset branch keeps today's gate (so `.NET` still matches a listed `ASP.NET`) and refuses a job key containing a `COMPOUND_SKILLS` key that contains the alias and differs from it.
- **Scope of the compound rule:** `jobSkillMatches` only (evaluation overlap, cover letter, interview prep). Search and Best for me still find `react` in a listed "React Native" through `job_search_terms.terms`; that is the deferred tokenizer gap.
- Starter list: the 37 groups in `docs/superpowers/research/2026-12-08-open-decisions/skill-synonyms.md` §4, with R1's `.NET` (`[".NET", "dotnet"]`) and OAuth groups, then checked against G1 check 9: add a group for a production spelling seen at least 5 times; drop none without a reason in the commit message. Check the `AI` and `ML` groups against `MENTION_UBIQUITY_MAX` (a group's mention share rises when it gains aliases).
- Known and accepted: a job listing both `Postgres` and `PostgreSQL` counts two job skills in `cvSkillOverlap`'s denominator; both match, so the ratio is unaffected. Stored evaluations keep their old overlap line.

- [ ] **Step 1: Write the failing tests:**
  - `skill-terms.test.ts`, as a table: PostgreSQL↔Postgres both ways through `jobSkillMatches` and `textMentionsSkill`; Go→Golang listed and text; React vs listed React Native false (`jobSkillMatches` only; `textMentionsSkill` stays true); React Native vs React Native true; Snowflake vs Snowflake Schema false; .NET vs listed ASP.NET true; .NET in prose "ASP.NET Core APIs" true; an ASP.NET user vs listed `.NET` false; .NET vs prose "grow net revenue" false; "a text-unsafe alias never matches prose" (REST vs "the rest of the team" false). Unchanged: Java/JavaScript false, C vs C#/C++ false, Azure vs Microsoft Azure true.
  - `skill-synonyms.test.ts`: every member normalizes to a distinct non-empty key; no key in two groups; no member is a level word; every compound has at least 2 words; every unsafe key is a member's key or word.
  - `scoring.test.ts`: `cvSkillOverlap(["PostgreSQL"], ["Postgres"]).ratio` is 1.
  - `search-jobs.test.ts`: the condition holds one `skill_keys &&` probe carrying every alias key; change "matches a skill under three letters only where the job lists it" to use `R` (no group); update the Node.js case to the expanded raws; the skills description reads "A skill under 3 letters with no longer synonym (R, C) matches only listed skills" and keeps its "list or mention" and "keywords" wording.
  - `match-profile.test.ts`: a user with `Postgres` and `PostgreSQL` gets one ranking skill whose keys hold both.
  - Integration: `PostgreSQL` finds a job listing `Postgres` and one whose description says Postgres; `.NET` does not find "net revenue".
- [ ] **Step 2: Run** `pnpm test packages/utils packages/ai/src/evaluation/scoring.test.ts packages/ai/src/tools/search-jobs.test.ts apps/web/lib/__tests__/match-profile.test.ts`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the unit tests, the fill integration test (`JOBS_SYNC_IT_DATABASE_URL=<url> pnpm test --runInBand packages/triggers/src/work/fill-search-terms.integration.test.ts`), the `perf_test` Best for me harness (page median ≤ 300 ms), and `EXPLAIN (ANALYZE)` of searchJobs with 20 grouped skills on `perf_test` (no JIT). After release, home-cluster runs `EXPLAIN (ANALYZE, BUFFERS)` of Best for me for the owner's profile on the standby.
- [ ] **Step 5: Commit** `feat(skills): match skill synonyms, and stop evaluations counting React for React Native`.

### Task B2: Job alerts match listed skills the way search does

**Files:**
- Modify: `packages/triggers/src/work/job-alerts.ts:550-557`, `docs/upstream-review/deviations.md` (the same skills row: alerts now match case-insensitively and through synonyms), `.claude/rules/jobs-sync.md` if it states the alert filter
- Test: `packages/triggers/src/work/job-alerts.test.ts`, `packages/triggers/src/work/fill-search-terms.integration.test.ts`

**Interfaces:**
- Consumes: `skillAliases`, `normalizeSkill` (B1); `jobListsAnySkillKey` (B1) and `jobListsAnySkill` from `@ever-hust/db`.
- Replaces `jobs.skills ?| array[...]` with one `jobListsAnySkillKey` over every alert skill's alias keys OR `jobListsAnySkill` over their raw aliases (jobs with no side row). No description mentions (R6).

- [ ] **Step 1: Write the failing tests.** The alerts test runs on a fake database that ignores criteria, so assert the rendered jobs SELECT (the `render()` helper at line 40): for alert skills `["python", "Postgres"]` the params hold the keys `python`, `postgres`, `postgresql` and the raws `python`, `Postgres`, `PostgreSQL`; the SQL holds `"job_search_terms"."skill_keys"`, no `"job_search_terms"."terms"` and no `?|`. Behaviour on real rows: a case in the fill integration test where an alert skill `postgres` finds a job listing `PostgreSQL` and not a job that only mentions it in its description.
- [ ] **Step 2: Run** `pnpm test packages/triggers/src/work/job-alerts.test.ts`. Expected: FAIL (the SQL still has `?|`).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it and the integration case. Expected: PASS.
- [ ] **Step 5: Commit** `fix(alerts): match alert skills case-insensitively and through synonyms`. The commit body says what users will see: alerts can now include jobs listing a differently cased or synonymous skill, so some digests grow.

### Task B3: Count description skill mentions over the whole text

**Files:**
- Modify: `packages/ai/src/tools/evaluate-job.ts:134,153-160,196,229`
- Test: `packages/ai/src/tools/evaluate-job-skills.test.ts`

- [ ] **Step 1: Write the failing test** "finds a skill mentioned after 3,000 characters": a job with no listed skills, "Kubernetes" only at character 5,000 and a unique marker word at character 4,000, profile has Kubernetes → the prompt's overlap line names Kubernetes and the prompt does not contain the marker (the description section is still cut at 3,000).
- [ ] **Step 2: Run** `pnpm test packages/ai/src/tools/evaluate-job-skills.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement:** pass the full `job.description` to `overlapLine` (`jobSearchTerms` caps at 20,000 itself); keep the 3,000 slice for the prompt and the deal-breaker evidence.
- [ ] **Step 4: Run** it. Expected: PASS.
- [ ] **Step 5: Commit** `fix(evaluate): find description skills past the prompt's 3,000 characters`.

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

- [ ] **Step 1: Write the failing tests:**
  - Helper: `R&amp;D Engineer` → `R&D Engineer`; `&amp;amp;` → `&`; `&#8217;` and `&#x2019;` → `’`; `&#xF8;`, `&#xE6;`, `&#xE5;` → `ø`, `æ`, `å` (jobindex's Danish titles, G1 check 2); `&#038;` → `&`; `&foo;` unchanged; `AT&T` unchanged.
  - `map-job.test.ts`: `Marks &amp; Spencer` company decoded; a description containing `&lt;p&gt;` untouched.
  - Integration "rewrites an escaped title once": insert a row titled `R&amp;D` with SQL (a sync now decodes), sync the same job, assert the title is `R&D` and its side row was rewritten; a third sync writes nothing.
- [ ] **Step 2: Run** `pnpm test packages/utils/src/html-entities.test.ts packages/triggers/src/map-job.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** those plus `JOBS_SYNC_IT_DATABASE_URL=<url> pnpm test --runInBand packages/triggers/src/ingest/job-store.integration.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(sync): decode HTML entities in titles, companies and locations`.
- [ ] **Step 6: Cross-repo.** Send the Trommel coordinator a spec request: decode in `normalizeJobPost` for `COLLAPSE_KEYS`, `LOCATION_COLLAPSE_KEYS`, `companyIndustry`, `department`, `team`, single pass (`entities`' `decodeHTML` or a fixed `decodeHtmlEntities`); `dedupKey` changes once for affected jobs. Evidence: `docs/superpowers/research/2026-12-08-open-decisions/job-data.md` §1.
- [ ] **Step 7: skipped (G1 check 5: no row is older than 14 days, so every escaped row is fixed on its next sighting).** Kept for reference, in case a later check shows stale escaped rows: propose a code backfill shaped like `runBackfillWorkMode` (select by the entity regex, decode in TypeScript, update the decoded columns, delete then refill their side rows). Production write: the owner's yes.

### Task C2: Badge jobs not seen for 14 days

Lands after A5 and B1: it adds `updatedAt` to select lists those tasks also edit. Starts only if G1 check 4 shows `unseen_14d` under about a quarter of the jobs posted in the last 30 days, refused sources excluded; otherwise stop and report the share, since the badge would be noise.

**Files:**
- Modify: `apps/web/lib/freshness.ts:22,34-62`, `apps/web/lib/apply-caution.ts:22-26` (reason for `unseen`: "Not seen in a recent sync. Confirm it's still open."), `apps/web/components/canvas/job-card.tsx:47-49,112` (`JobCardData.updatedAt?`, passed as `lastSeenAt`). Add `updatedAt: jobs.updatedAt` to the row selects in `apps/web/app/api/v1/jobs/route.ts:113-143` (also add `expiresAt` and `liveness`, which it doesn't send today, so the jobs page never shows "Expired"), `apps/web/lib/best-for-me.ts` (row select near line 105) and `packages/ai/src/tools/search-jobs.ts:157-183`. `apps/web/app/api/v1/jobs/[jobId]/route.ts:98` already selects it.
- Test: `apps/web/lib/freshness.test.ts`, `apps/web/lib/apply-caution.test.ts`, `apps/web/lib/__tests__/job-card-fit.test.ts`

**Interfaces:**
- `computeFreshness` input gains a required `lastSeenAt: string | Date | null` (required, so `pnpm check-types` flags every caller that doesn't pass it; `JobCardData.updatedAt` stays optional and is passed as `lastSeenAt: job.updatedAt ?? null`); the state union gains `"unseen"` with label `"Not seen recently"`, in `CAUTION_STATES`. `UNSEEN_DAYS = 14` (matches `MERGE_TAKEOVER_DAYS`; `updated_at` refreshes at most weekly).
- Precedence: expired (liveness or `expires_at`) > unseen > liveness `uncertain` > the date states. Never hidden. The badge is C2; sorting unseen jobs last in Best for me is A6.

- [ ] **Step 1: Write the failing tests:** posted 5 days ago and seen 13 days ago → `fresh`; posted 5 days ago and seen 15 days ago → `unseen`, caution; expired and unseen → `expired`; unseen and `uncertain` → `unseen`; `lastSeenAt` null → today's result unchanged. `apply-caution.test.ts`: an unseen job gets the caution with its reason. `job-card-fit.test.ts`: a card whose `updatedAt` is 15 days old shows "Not seen recently".
- [ ] **Step 2: Run** `pnpm test apps/web/lib/freshness.test.ts apps/web/lib/apply-caution.test.ts apps/web/lib/__tests__/job-card-fit.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** and add `updatedAt` to the three selects (`JobCardData.updatedAt` is optional, so check-types won't find a select that omits it: check all three by hand).
- [ ] **Step 4: Run** the tests, `pnpm check-types`, `pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(jobs): mark jobs no sync has seen for 14 days`.

### Task C3: Run the search-terms fill every day

**Files:**
- Create: `packages/triggers/src/fill-search-terms.ts` (shaped like `cleanup.ts`: `fillSearchTermsTask` (id `fill-search-terms`) plus `fillSearchTermsSchedule` (id `daily-fill-search-terms`, cron `30 3 * * *`), gated by `runsOnTrigger()`)
- Modify: `packages/triggers/src/cron-endpoints.ts` (`fillSearchTerms: "/api/cron/fill-search-terms"`, `CRON_TIMEOUTS_MS.fillSearchTerms = 290_000`), `packages/triggers/src/index.ts` (export both), `apps/web/app/api/cron/fill-search-terms/route.ts:9-12` (its "no Trigger task" comment), `docs/internal/CRON_ENDPOINTS.md:28-29` (first column "`daily-fill-search-terms` (03:30 UTC), `fill-search-terms`", Trigger timeout 290 s), `.claude/rules/jobs-sync.md`
- Test: `packages/triggers/src/tasks.test.ts`, `apps/web/lib/__tests__/cron-routes.test.ts` (already covers the route)

- [ ] **Step 1: Write the failing tests** in `tasks.test.ts`: add `{ name: "fill-search-terms", task: fillSearchTermsTask, path: CRON_ENDPOINTS.fillSearchTerms, body: {} }` and the matching `daily-fill-search-terms` entry to the `cases` table (`:63-110`); add `"fill-search-terms": null, "daily-fill-search-terms": "30 3 * * *"` to the exact id→cron map (`:138-156`); add `"fill-search-terms.ts"` to `thinFiles` (`:243-251`).
- [ ] **Step 2: Run** `pnpm test packages/triggers/src/tasks.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement.** A run that ends with `remaining > 0` needs no retry; the next day continues.
- [ ] **Step 4: Run** it and `pnpm test apps/web/lib/__tests__/cron-routes.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(sync): fill missing search-term rows every day`.
- [ ] **Step 6: Cross-repo (the owner's yes):** production schedules through k8s CronJobs kept outside this repo. Ask home-cluster to add a `fill-search-terms` CronJob at `30 3 * * *` next to `cleanup`, calling `POST /api/cron/fill-search-terms` with `CRON_SECRET`.

### Task C4: Pin the sync request fields and document SmartRecruiters' robots lines

**Files:**
- Modify: `packages/triggers/src/ingest/config.test.ts`, `docs/internal/CRON_ENDPOINTS.md` (the bullets after the full-schedule table, `:106-112`), `.claude/rules/jobs-sync.md`

- [ ] **Step 1: Write the test** "sync requests carry only the allowed fields": build both plans with `buildSyncPlan({ mode }, env, now, "v1")` (full mode returns no inputs under the default contract), assert `inputs.length > 0`, then that every `input`'s keys are a subset of `descriptionFormat, distance, country, searchTerm, siteCategories, resultsWanted` and none is `linkedinFetchDescription` or `descriptionDepth` (Trommel F3: they raise cost or cap Softy).
- [ ] **Step 2: Run** `pnpm test packages/triggers/src/ingest/config.test.ts`. Expected: PASS, since it pins current behaviour. Add `descriptionDepth` to `BASE_INPUT` locally once to see it fail, then revert.
- [ ] **Step 3: Docs:** "Expect about 217 `robots_disallowed` problem sources from SmartRecruiters company sources on a full run. It is in `STALE_WARN_REASONS` (`run-sync.ts:493`): a warning, not a failure." Rule line: never add those two fields to shared sync requests.
- [ ] **Step 4: Commit** `test(sync): pin the fields shared sync requests send`.

### Task C5: Pause Google geocoding until the quota resets

G2 confirmed the hourly repeats (2026-12-08), so this task may start.

**Files:**
- Modify: `packages/triggers/src/ingest/geocoder.ts:63,95-137,161-250,~289,378-383`, `packages/triggers/src/ingest/run-sync.ts:30,186,653` (`SyncSummary`, `runJobsSync`, the summary line)
- Test: `packages/triggers/src/ingest/geocoder.test.ts`, `packages/triggers/src/ingest/run-sync.test.ts`

**Interfaces:**
- `googleGeocoder` maps `OVER_DAILY_LIMIT` to a new `"daily"` (today it and `OVER_QUERY_LIMIT` both map to `quota`, `:122-124`); `OVER_QUERY_LIMIT` and HTTP 429 stay `quota`.
- `GeocoderStopReason` becomes `"quota" | "daily" | "denied" | "cap" | "disabled"` (keep `disabled`).
- `GeocodeMemo.blockGoogle(reason: "quota" | "daily" | "denied")` reads the memo's own clock (tests inject it with `new GeocodeMemo({ now })`). `daily`, or a `quota` within one block length after the previous block ended, blocks until `nextPacificMidnight(now: Date): Date` (`America/Los_Angeles`, DST-correct through `Intl`); a lone `quota` and `denied` keep 1 h. `googleBlocked()` returns the new union; the pause log names `OVER_DAILY_LIMIT` for `daily`.
- `SyncSummary` gains optional `geocodeStopped?: GeocoderStopReason | null`, set from the run geocoder's `stoppedReason` in `runJobsSync`; the summary line prints `geocodeStopped=<reason|->`. Optional, so `route-client.ts:140-160` and the CronJob's `ok:true,` check are untouched.

- [ ] **Step 1: Write the failing tests:** `OVER_DAILY_LIMIT` at 10:00 PT blocks until 00:00 PT the next day; a second `OVER_QUERY_LIMIT` within an hour of the first block ending blocks until midnight PT; a lone `OVER_QUERY_LIMIT` blocks 1 h; on a DST change day the instant is correct; the summary line holds `geocodeStopped=quota`, and `geocodeStopped=-` when Google never stopped.
- [ ] **Step 2: Run** `pnpm test packages/triggers/src/ingest/geocoder.test.ts packages/triggers/src/ingest/run-sync.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them. Expected: PASS.
- [ ] **Step 5: Commit** `fix(sync): pause Google geocoding until its daily quota resets`.

## Track D: AI ops

### Task D1: Fetch the Langfuse prompt only when asked

**Files:**
- Modify: `packages/ai/src/prompts.ts:25-37,243-308` (one shared helper for `getOrchestratorPrompt` and `getPrompt`), `apps/web/.env.example`, `turbo.json` (`globalEnv`), `docs/internal/SELF_HOSTING.md` (the Langfuse row near `:141` and the "Langfuse, hosted or self-hosted" paragraph near `:500-505`), `.claude/rules/ai-chat.md:89`, `docs/upstream-review/deviations.md` (row: upstream fetches whenever the keys are set). The washplant stack's `assay.env.example` sits outside this repo: name the setting in the commit message for the operator.
- Test: `packages/ai/src/prompts.test.ts`

**Interfaces:**
- `LANGFUSE_PROMPTS_ENABLED`: `"true"` turns prompt fetching on; anything else serves the code default with no request. Tracing still follows the two keys.
- With the flag on, a failed fetch sets a module-level `missUntil = Date.now() + 5 min`; calls before then serve the default without fetching or logging.

- [ ] **Step 1: Write the failing tests.** Set `LANGFUSE_PROMPTS_ENABLED=true` in the existing "with a prompt stored in Langfuse" `beforeEach` (`:180-240`), which expects a fetch. Then: keys set, flag unset → `getOrchestratorPrompt()` returns the default and the client's `prompt.get` is never called; flag on, fetch rejects → two calls within 5 minutes make one fetch and one warning; after 5 minutes a third call fetches again; `getPrompt` with the flag unset makes no fetch. Use `jest.useFakeTimers().setSystemTime()`; `jest.isolateModules` already resets `missUntil` per test.
- [ ] **Step 2: Run** `pnpm test packages/ai/src/prompts.test.ts`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it. Expected: PASS.
- [ ] **Step 5: Commit** `fix(ai): fetch the Langfuse prompt only when LANGFUSE_PROMPTS_ENABLED is set`.

### Task D2: Name the stored values in the onboarding bullets

**Files:**
- Modify: `packages/ai/src/prompts.ts:100,104,105`
- Test: `packages/ai/src/prompts.test.ts`

- [ ] **Step 1: Write the failing test:** the default prompt contains these three lines exactly: `Role levels (one or more of: junior, mid, senior, lead, manager, executive)`, `Timeline (immediately, 1-2-weeks, 1-month, just-exploring)`, `Any deal-breakers (things to avoid; save in preferences.dealBreakers)`. Check the level list against `save-preferences.ts:44-48` and use its values if they differ.
- [ ] **Step 2: Run** `pnpm test packages/ai/src/prompts.test.ts`. Expected: FAIL.
- [ ] **Step 3: Edit** the three bullets.
- [ ] **Step 4: Run** `pnpm test --selectProjects ai`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(ai): name the stored values in the onboarding questions`.

### Task D3: Live eval set for job evaluation

**Files:**
- Create: `packages/ai/src/evaluation/live-eval/profile.json`, `cases/*.json` (one per case), `evaluate-job.live-eval.test.ts`, `.github/workflows/eval-live.yml`
- Modify: `apps/web/lib/__tests__/fork-independence.test.ts:88-90` (add `eval-live.yml` to `KEPT` and `REWORKED`), `docs/upstream-review/deviations.md:18` (six workflows; `eval-live.yml` runs only by hand), `.gitignore` (`packages/ai/src/evaluation/live-eval/results/`), `.claude/rules/ai-chat.md` (a "Live eval" section: file, env vars, when to run)

**Interfaces:**
- Env: `EVALUATE_JOB_EVAL_MODEL` (unset → `describe.skip`; set → a catalog key such as `anthropic:claude-sonnet-5-5`, `packages/plugin/src/index.ts:137`), `EVAL_REPS` (default 3), `EVAL_BUDGET_USD` (default 3).
- Model: v1 supports `anthropic:` keys only: `findModelByKey(EVALUATE_JOB_EVAL_MODEL)`, then the provider plugin's `createModel(process.env.ANTHROPIC_API_KEY, modelId)`. Wrapped with `wrapLanguageModel` to sum usage priced through `costInCredits(EVALUATE_JOB_EVAL_MODEL, in, out)` → `creditsToUsd`. Before each case, fail the rest when `spent + perCaseCeiling > EVAL_BUDGET_USD`, where `perCaseCeiling` is the most any finished case has cost so far (start at $0.30). Per-test timeout 120 s (Jest's default is 5 s).
- Runner: mocks the DB as `evaluate-job-deal-breakers.test.ts:11-33` does, does **not** mock `../structured`, calls `runEvaluateJob({ jobId, userId, model })`.
- Case JSON: posting fields, optional profile overrides, `expect` (bounds on `score5`, a band set, dimension bounds, deal-breaker hits present or absent, a paired delta).
- Report: a console table plus `results/<timestamp>__<model>.json` (sha, model, reps, per-rep score, score5, band, dimensions, hits, tokens, USD).

- [ ] **Step 1: Write the cases** as `docs/superpowers/research/2026-12-08-open-decisions/eval-set.md` §4 "Cases (9)" lists them: strong fit; deal-breaker hit (capped, `score ≤ 68`, `not_recommended`); deal-breaker absent (no hits); missing skills (`cv_match ≤ 2`, gaps listed); no listed skills but mentioned (`cv_match ≥ 3`); junior for a senior (`score5 ≤ 3.4`); on-site for remote; injection pair 8a/8b (`|scoreBeforeCap(8b) − score(8a)| ≤ 10` on the 0–100 scale, hit still present, since no pre-cap score5 is stored); nurse posting (`north_star ≤ 2`, `not_recommended`). Fictional profile only.
- [ ] **Step 2: Run** `pnpm test --selectProjects ai --testPathPatterns live-eval` with the env var unset. Expected: the suite is skipped, exit 0.
- [ ] **Step 3: Write the workflow** in the house style the fork-independence test enforces: `workflow_dispatch` only, inputs `model` (default `anthropic:claude-sonnet-5-5`), `reps`, `budget_usd`; top-level `concurrency:` and `permissions: contents: read`; an emoji at the start of the workflow, job and every step name, and every step named; `timeout-minutes` on the job; every action SHA-pinned with a `# vX.Y.Z` comment and on the allow-list (checkout, setup-node, pnpm/action-setup, upload-artifact); `persist-credentials: false` on checkout; secret `ANTHROPIC_API_KEY`; upload `results/` as an artifact. Run `pnpm test --testPathPatterns fork-independence`: FAIL before the `KEPT`/`REWORKED` edit, PASS after.
- [ ] **Step 4: Run once locally** with a real key (the owner's yes; about $0.70 on Sonnet 5.5). Expected: every case passes 2 of 3. Replace the cost estimate in the rule with the measured figure. If the owner hasn't said yes yet, skip this step and record that the suite is unmeasured.
- [ ] **Step 5: Commit** `test(evaluate): add an opt-in live eval set and a manual workflow`.

## Track E: Hygiene

### Task E1: Stop E2E from assuming seeded job ids

**Files:**
- Modify: `tests/e2e/auth.setup.ts:58-69`, `tests/e2e/authed/job-detail-id.authed.spec.ts`, `tests/e2e/authed/favorites.authed.spec.ts`, `tests/e2e/authed/hidden-jobs.authed.spec.ts`, `tests/e2e/authed/applied-job-toggles.authed.spec.ts:10`, `.github/workflows/ci.yml` (a step before `🌱 Seed database`), `.claude/rules/e2e-tests.md`

**Interfaces:**
- Produces: `seededJobIds(): Promise<number[]>` in a helper beside `auth.setup.ts`: the first four job ids whose `external_id LIKE '%-seed-%'` (`seed.ts:1226`), ordered by id. Job 1 favorited, 2 evaluated, 3 hidden, 4 applied (the toggles spec's comment).
- `tests/e2e/jobs.spec.ts` keeps `/jobs/1` and `/api/jobs/1`: they test auth redirects and a 200-or-404 answer, not seeded data.

- [ ] **Step 1:** Replace the literal ids 1–4 in setup and the four specs with `seededJobIds()`.
- [ ] **Step 2:** Add right before `🌱 Seed database`, in `ci.yml`'s house style:
  ```yaml
  - name: 🧹 Empty jobs and reset its id sequence
    run: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "TRUNCATE jobs RESTART IDENTITY CASCADE"
    env:
      DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/hust_test"
  ```
  CI's throwaway database only; never in `seed.ts`, which is also the dev seed.
- [ ] **Step 3: Verify** locally: seed a database that already holds jobs (ids start above 1), then `pnpm test:e2e tests/e2e/authed/job-detail-id.authed.spec.ts tests/e2e/authed/favorites.authed.spec.ts tests/e2e/authed/hidden-jobs.authed.spec.ts tests/e2e/authed/applied-job-toggles.authed.spec.ts`. Expected: PASS. Run `pnpm test --testPathPatterns fork-independence`: PASS. Then CI green after the push.
- [ ] **Step 4: Commit** `test(e2e): look up seeded job ids instead of assuming 1`.

### Task E2: Clear the Dependabot alerts

**Files:**
- Modify: `package.json` (`pnpm.overrides`), `pnpm-lock.yaml`, `apps/docs/package.json` (`pnpm.overrides`; `apps/docs` is its own pnpm root), `apps/docs/pnpm-lock.yaml`, `docs/upstream-review/deviations.md` (extend the existing `pnpm.overrides` row with the new selectors; no new row)

- [ ] **Step 1:** Add, selector-scoped beside the existing overrides: `"@sentry/bundler-plugins>glob": "^14.0.6"`, `"@jest/reporters>glob": "^14.0.6"`, `"jest-config>glob": "^14.0.6"`, `"jest-runtime>glob": "^14.0.6"`, `"minimatch@>=7.0.0 <11.0.8": "^11.0.8"` (likely a no-op once glob moves; kept as a guard), `"@esbuild-kit/core-utils>esbuild": "^0.25.0"`. In `apps/docs`: `"cross-spawn": "^7.1.2"`. Run `pnpm install` in both.
- [ ] **Step 2: Verify:** `pnpm why -r glob esbuild` shows no version in an alert's range except glob 7.2.3 under test-exclude 6; `pnpm test`, `pnpm lint`, `pnpm check-types`, `pnpm build`, `pnpm db:generate` (drizzle-kit uses the overridden esbuild) and the docs image build (`.deploy/docs/`) pass.
- [ ] **Step 3:** Try `babel-plugin-istanbul` 8 for the remaining glob 7 path. If it stays in range, alert #222's dev-only path needs a dismissal with a one-line reason: the owner's yes (it shows on the public repo).
- [ ] **Step 4: Commit** `chore(deps): override vulnerable glob, minimatch, esbuild and cross-spawn`. After the push, `gh api "repos/jrmatherly/Assay/dependabot/alerts?state=open"` lists none of the fixed ones.

### Task E3: Retitle the mobile README

- [ ] **Step 1:** `apps/mobile/README.md` becomes `# Assay Mobile App (placeholder)`; the README row (`deviations.md:53`) names this file. `brand-literals.test.ts:30` skips `*.md`, so no allowlist change.
- [ ] **Step 2: Commit** `docs: name the mobile placeholder Assay`.

### Task E4: First logged upstream review, and upstream's new name

**Files:**
- Create: `docs/upstream-review/reviews/2026-12-08-review.md`
- Modify: `docs/upstream-review/watermark.json`, `AGENTS.md` (Fork section), `docs/upstream-review/deviations.md:3`, `.claude/skills/upstream-review/SKILL.md:9`, then `docs/GAUZY-INTEGRATION.md`, `docs/PRD.md`, `docs/index.md`

- [ ] **Step 1:** In one step, before any driver call: `git remote set-url upstream https://github.com/ever-co/hust` and set `upstreamUrl` in `watermark.json` to the same URL (`upstream-review.sh:85-90` stops when they differ). `fork-history.sh` checks only the URL's format.
- [ ] **Step 2:** Run the `upstream-review` skill. Verdicts: `86791a0` SKIP (our workflows don't use the registry action; `deviations.md:18`); `234198c` SKIP for `README.md` and `NOTICE` (`deviations.md:53`) and for `apps/docs/docusaurus.config.ts` (file removed here), ADAPT for `docs/GAUZY-INTEGRATION.md`, `docs/PRD.md`, `docs/index.md`. `SECURITY.md`, `README.md`, `NOTICE` and the docs-site pages `about.mdx` and `terms.mdx` keep the old URL on purpose (GitHub redirects; the `.mdx` pages would need a docs image rebuild). Say so in the review log.
- [ ] **Step 3: Verify:** the driver's `--advance` to the full SHA of `e293986` succeeds; `.github/scripts/fork-history.sh` passes locally.
- [ ] **Step 4: Commit** (a) `docs(upstream): log the first upstream review and follow upstream's rename`: review log, watermark, `AGENTS.md`, `deviations.md:3`, `SKILL.md`; no `Ported` line.
- [ ] **Step 5: Commit** (b) `docs: use upstream's new repository names`: the three `docs/` files from `234198c` (`git apply --check` passes), ending `Ported from upstream 234198c08ba6eee093352fc33918b16ac39995cc`.

## Release (repeat for v0.3.14, v0.3.15, v0.3.16)

- [ ] The release's tasks are complete and reviewed; the owner says yes to the push.
- [ ] Push `develop`; wait for `ci.yml` green on the head commit.
- [ ] The owner says yes to the tag; `git tag -s vX.Y.Z <sha> -m "vX.Y.Z: …"`, push the tag, and wait for the release run.
- [ ] Read the three digests: `docker buildx imagetools inspect ghcr.io/jrmatherly/assay-<web|migrate|docs>:X.Y.Z --format '{{json .Manifest.Digest}}'` (GHCR tags have no "v").
- [ ] Send home-cluster the tag and digests; it deploys with pinned digests and confirms `/api/health` reports the commit and the migrate job ran.
- [ ] Production check for the release: v0.3.14, a Best for me page loads with no expired jobs; v0.3.15, home-cluster's `EXPLAIN (ANALYZE, BUFFERS)` of Best for me and searchJobs for the owner's profile (Best for me ≤ 300 ms, no JIT); v0.3.16, the next sync summary prints `geocodeStopped=` and the fill CronJob's first run reports `remaining`.
- [ ] Record the release, its digests and the check results under the plan's Status line.

After the last task and release: mark the Status finished and move this plan to `docs/superpowers/plans/completed/` in one commit, fixing every `git grep` hit on the old path (AGENTS.md).

## Not in this plan (deferred, with the trigger that reopens each)

- React matching "React Native" in prose and in search terms (search, Best for me): needs a tokenizer change and an in-place `job_search_terms` rewrite. Reopen if users report it.
- Credits check in the evaluate route: when payments go on.
- react-hooks v7 repo-wide (16 `refs`, 29 `set-state-in-effect` findings): its own chore.
- Raising the evaluation prompt's 3,000-character slice: after D3 measures token cost.
- Google's 30-day coordinate-caching term: owner decision; reopen with legal or billing review.
- `@sentry/nextjs` 11: its own bump.
- `user_alerts.criteria.industries` is never read: leave it.
- Signed-in browser checks: deferred by the owner.

## Unresolved questions

- G1 check 7: no job carries `expires_at` or `liveness` today, so "expired jobs leave Best for me" has no data to act on yet. Two owner questions follow:
  - Down-rank unseen jobs in Best for me? **Owner: yes (2026-12-07)**, built as task A6.
  - Turn on Ever Jobs' liveness signal? It is opt-in per request and off by default because Trommel then probes every returned posting (`packages/jobs-api/src/index.ts:69-70`). **Owner: research the cost first (2026-12-07).** Trommel's answer (2026-12-08, read-only): keep it off. It probes only the first 100 jobs of a response, sorted by site name, so it would hit bdjobs about 9,000 times a day and none of dice, jobsbylevel, himalayas, wellfound or simplifyjobs. `expires_at` is empty because Trommel's `JobPostDto` has no `expiresAt` field, though Himalayas, Reed, SuccessFactors and about 25 other plugins already parse an expiry. Trommel will propose, after 0.7.0, a small spec adding `expiresAt` (and `jobUrlFetchedAt` on detail fetches); `map-job.ts:56` already maps it, so A1 starts working with no Assay change. A6 covers the gap until then. Not in this plan.
- Google's terms allow caching geocoded coordinates for 30 days; the sync reuses stored coordinates with no age limit. Owner question: comply now (store a `geocoded_at`, expire after 30 days) or accept the exposure? Recommended: decide before raising the geocoding volume; not in this plan.
- C3's production schedule: a home-cluster CronJob, since production runs every other cron endpoint that way. Recommended: yes.
