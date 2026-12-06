# Best for me ranking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Finished. Approved by the owner on 2026-12-06 after one review round. Every task landed in `6b00cf3..be8613c`, released as v0.3.7 (`5ee08da`) and deployed on 2026-12-06.

**Goal:** "Best for me" on the Jobs page ranks jobs for the signed-in user even before any job is evaluated, in a stable order, and can score its top jobs automatically when the user turns that on.

**Architecture:** One query module (`apps/web/lib/best-for-me.ts`) owns the ranking:
1. The stored fit score.
2. A profile-match score computed in SQL from the user's skills, headline and preferences.
3. The posting date, with undated jobs last.
4. The job id.

The query leaves out jobs the user hid. `GET /api/user/recommended-jobs` lists through it. A new `POST /api/user/recommended-jobs/evaluate` takes the top unscored jobs from the same ranking and evaluates them after the response (`after()` from `next/server`, then the existing `runBatchEvaluate`). It runs only when the new `autoEvaluateBestForMe` preference is true. The job card labels unscored jobs.

**Tech Stack:** Next.js 16.4.6 route handlers and `after()`, Drizzle ORM 0.45 `sql` with postgres-js on Postgres 18, Jest (ts-jest) plus opt-in real-Postgres integration tests, React 19 client components.

**Spec:** this plan carries its own spec. Findings measured on production on 2026-12-06 through the owner's signed-in session:
- `GET /api/user/recommended-jobs` orders by `evaluations.score DESC NULLS LAST, jobs.date_posted DESC` (`apps/web/app/api/user/recommended-jobs/route.ts:83`). The owner had no evaluations, so the list was the whole catalog by date.
- Postgres sorts NULL first under DESC: all of the top 100 had no `date_posted`.
- No tie-break: two identical requests shared 0 of their first 25 jobs.
- Only `runEvaluateJob` (`packages/ai/src/tools/evaluate-job.ts:393`, an upsert) writes `evaluations`. The chat's `evaluateJob` and `batchEvaluate` tools and `runBatchEvaluate` (`POST /api/cron/batch-evaluate`) call it, and nothing calls that cron route.

Owner decisions (2026-12-06):
- Build A (stable order, undated last), B (rank unscored jobs by profile), C (automatic evaluation of the top jobs) and D (label unscored jobs).
- C is a user setting, a toggle in Settings, **off by default**.

Not in scope, offered to the owner separately: removing expired jobs from Best for me. "Most recent" keeps showing them with a badge (`apps/web/lib/freshness.ts`).

## Global Constraints

- pnpm only: `mise exec node@26.13.1 -- pnpm …`. Jest flags go straight after `pnpm test`.
- Write each failing test first and see it fail for the stated reason.
- After editing any `.ts`/`.tsx`, run `pnpm check-types` and `pnpm lint`.
- Every unit test passes with `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED` both `true` and unset.
- Match the style around each edit, and never run `pnpm format` over a file.
- Read the rule file before touching its area: `api-routes.md`, `web-ui.md`, `ai-chat.md` ("Tool model calls"), `database.md`, `unit-tests.md`, `e2e-tests.md`.
- No schema change. The new preference lives in `users.preferences` JSON.
- SQL in `sql` templates:
  - Never put a JS array in a template. drizzle expands it into a parameter list (`($1, $2)`). Send one array parameter with `${sql.param(arr)}::text[]`. That also handles an empty array.
  - Never put a raw `Date` in a template under postgres-js. Use column operators (`gt(jobs.expiresAt, now)`) or `sql.param(value, column)`.
  - Never order by a bare integer: Postgres reads it as a column position.
- A unit test that only renders SQL text cannot catch the three mistakes above. Every query change is proven by the real-Postgres test in `apps/web/lib/__tests__/best-for-me.integration.test.ts`.
- Automatic evaluation never runs unless `preferences.autoEvaluateBestForMe === true`. A missing value means off.
- Automatic evaluation is billed through `runBatchEvaluate` (payments on, not BYOK, not a fallback answer, with its credit gate). It runs on the model `runBatchEvaluate` picks: the tier default from the stored subscription status, a known gap listed in `api-routes.md`.
  - Without paid access, each job counts against `checkEvaluationLimit` (10 a day, shared with the chat).
  - With paid access (every signed-in non-guest while payments are off), automatic runs have their own cap: `AUTO_EVALUATIONS_PER_DAY = 20` per user. This is a tunable default; the owner may change it.
  - Both limits are consumed when a job is picked, not when its evaluation succeeds, the same as searches.
- Before each commit: `/simplify`, then `/code-review` on the commit's diff. A change to what a route returns or a page shows updates the matching `tests/e2e/` spec in the same commit.
- A new standing difference from upstream gets a row in `docs/upstream-review/deviations.md` in the commit that makes it.

## Review Focus

1. **A profile with nothing to match on:** date order, undated last, and a note saying the profile is empty. Pinned in Task 3 (`ranks by date when the profile has no terms`) and Task 4.
2. **Headline text full of punctuation** (`C++`, `C#`, `Node.js`, quotes, `&`, `|`, `!`): no 500, and the words still match. Pinned in Task 3 (`matches a headline with punctuation`).
3. **Load more after scores changed between pages:** no duplicate cards. Pinned in Task 7 (`appends without duplicates`).
4. **Two Best for me opens at once with automatic evaluation on:** one run per user per pod, and the run marker is cleared even when a step throws. Pinned in Task 6.
5. **A guest at the evaluation limit, or a user at the automatic cap:** nothing is evaluated, the page says so, and nothing errors. Pinned in Task 6 and Task 7.

---

### Task 1: Stable order, undated last, hidden jobs out (fix A)

**Files:**
- Create: `apps/web/lib/best-for-me.ts`, `apps/web/lib/__tests__/best-for-me.integration.test.ts`
- Modify: `apps/web/app/api/user/recommended-jobs/route.ts`, `.github/workflows/ci.yml:249-252` (add `best-for-me\.integration` to that step's `--testPathPatterns` and `BEST_FOR_ME_IT_DATABASE_URL` to its env)
- Test: `apps/web/lib/__tests__/recommended-jobs-route.test.ts`, `apps/web/lib/__tests__/route-pagination-parsing.test.ts` (both import this route with their own `@ever-hust/db` and `drizzle-orm` mocks: keep them passing)

**Interfaces:**
- Produces:
  - `selectBestForMe(userId: string, opts: { limit: number; offset: number; unscoredOnly?: boolean }): Promise<{ rows: BestForMeRow[]; total: number }>`
    - Order: `evaluations.score DESC NULLS LAST`, `jobs.date_posted DESC NULLS LAST`, `jobs.id DESC`.
    - Where: `not exists (select 1 from user_jobs where user_id = $user and job_id = jobs.id and status = 'hidden')`, plus `evaluations.id is null` when `unscoredOnly`.
    - `total` counts the same where.
    - `BestForMeRow` is the route's current job fields plus `fitScore`, `fitBand`, `fitStale`.
  - `withFitStale(rows, currentFingerprint: string | null)` is the mapping from `route.ts:93-99`, moved unchanged.
  - The route becomes a thin caller of `selectBestForMe`.

- [ ] **Step 1: Write failing tests.**
  - The integration file is opt-in on `BEST_FOR_ME_IT_DATABASE_URL` naming a `_it`/`_test` database, skipped when unset. Copy the guard and the `postgres` mock from `user-preferences-lock.integration.test.ts`.
  - `beforeEach` deletes from `evaluations`, `user_jobs` and `jobs`, and deletes the test users. The database is throwaway.
  - Seed one user and jobs. Tests:
    - `puts scored jobs first, then dated jobs newest first, undated last`.
    - `breaks ties by id, so two requests return the same order`.
    - `pages without repeats`: offsets 0 and 3 with limit 3 share no id, and together equal `limit 6`.
    - `leaves hidden jobs out of the list and the total`.
    - `unscoredOnly returns only jobs without this user's evaluation`.
  - Move the two fitStale cases of `recommended-jobs-route.test.ts` into a unit test of `withFitStale` (`apps/web/lib/__tests__/best-for-me.test.ts`).
  - Rewrite the route tests to mock `../best-for-me` (in both route test files). Assert that the route passes `limit`/`offset` through and returns `{ jobs, total, limit, offset, hasMore }`.
- [ ] **Step 2: Run against a throwaway Postgres.**
  - `docker run -d --rm --name assay-it-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=hust_test -p 55450:5432 postgres:18`
  - `DATABASE_URL=postgresql://postgres:postgres@localhost:55450/hust_test pnpm db:push`
  - `BEST_FOR_ME_IT_DATABASE_URL=… pnpm test --selectProjects web-lib --runInBand --testPathPatterns 'best-for-me|recommended-jobs-route|route-pagination'`
  - Expected: FAIL, the module is missing.
- [ ] **Step 3: Implement** `selectBestForMe` and `withFitStale`, and make the route call them.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `fix(jobs): give Best for me a stable order with undated jobs last`. Update the Best for me bullet in `.claude/rules/web-ui.md`.

### Task 2: Match terms from the user's profile (B, pure part)

**Files:**
- Create: `apps/web/lib/match-profile.ts`
- Test: `apps/web/lib/__tests__/match-profile.test.ts`

**Interfaces:**
- Consumes: `allCandidateSkills` from `@ever-hust/ai/tools/candidate-skills`. That subpath is already exported, and it keeps this pure test from loading the whole AI package.
- Produces:
  ```ts
  interface MatchProfile {
    skills: string[];          // lower case, deduped, max 30
    titleText: string;         // headline, else the CV's headline, with level words removed; "" when none
    remote: "remote" | "onsite" | null; // hybrid/any/missing → null
    locations: string[];       // each comma-separated part of preferences.locations, trimmed, ≥ 2 chars, max 20
    levels: string[];          // preferences.roleLevel, lower case (text or array)
    salaryMinAnnual: number | null;
    salaryCurrency: string | null; // upper case
  }
  function matchProfile(user: { skills: unknown; cvParsedData: unknown; preferences: unknown; headline: string | null }): MatchProfile
  function isEmptyProfile(p: MatchProfile): boolean
  ```
  - Level words removed from `titleText`, as whole words, case-insensitive: `senior, junior, jr, sr, lead, principal, staff, mid, entry, intern, head`. Level has its own signal.
  - Postgres does the tokenising (Task 3), so `Node.js` stays one lexeme as it is in job titles.

- [ ] **Step 1: Write failing tests:**
  - `unions profile and CV skills, lower case, deduped`.
  - `takes the headline and drops level words`: `"Senior Node.js Engineer"` gives `"Node.js Engineer"`.
  - `falls back to the CV headline`.
  - `maps remote preference`.
  - `splits locations on commas`: `["Berlin, Germany"]` gives `["Berlin","Germany"]`.
  - `accepts roleLevel as text`.
  - `is empty with no skills, headline or preferences`.
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns match-profile`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5:** Commit together with Task 3.

### Task 3: Profile score in the ranking (B, query)

**Files:**
- Modify: `apps/web/lib/best-for-me.ts`, `apps/web/app/api/user/recommended-jobs/route.ts`, `tests/e2e/authed/recommended.authed.spec.ts`
- Test: `apps/web/lib/__tests__/best-for-me.integration.test.ts`

**Interfaces:**
- Consumes: `MatchProfile`, `isEmptyProfile`.
- Produces:
  - `profileMatchScore(p: MatchProfile): SQL | null`, an integer expression from 0 to 100. It is null when the profile is empty, in which case the order term is omitted, never a literal `0`.
  - `selectBestForMe` adds the term between the fit score and the date, and returns `matchScore` per row (`0` when null) and `profileEmpty: boolean`.
  - The route returns `profileEmpty` and `autoEvaluate: boolean` (`preferences.autoEvaluateBestForMe === true`, read from the users row it already selects), so the Jobs page needs no profile query.

Score weights (sum 100). A term is left out when its profile field is empty:

| Signal | Points | SQL |
|---|---|---|
| Title | 35 | `to_tsvector('english', title) @@ replace(plainto_tsquery('english', ${titleText})::text, '&', '\|')::tsquery`, guarded by `numnode(...) > 0` |
| Skills | 35 | `least(7, (select count(*) from jsonb_array_elements_text(case when jsonb_typeof(skills) = 'array' then skills else '[]'::jsonb end) s where lower(s) = any(${sql.param(skills)}::text[]))) * 5` |
| Remote | 10 | `remote` → `coalesce(is_remote,false)`, `onsite` → `not coalesce(is_remote,false)` |
| Location | 10 | any part ILIKE `'%' || part || '%'` against city, state or country, with parts escaped by `escapeIlike` and sent as `sql.param(parts)` with `exists (select 1 from unnest(...) p where …)` |
| Level | 5 | `lower(job_level) = any(${sql.param(levels)}::text[])` |
| Salary | 5 | annualised `coalesce(salary_max, salary_min)` ≥ `salaryMinAnnual`, when `upper(salary_currency)` equals `salaryCurrency` or the user set none. Annualise with `case lower(salary_interval)`: `hourly`×2080, `daily`×260, `weekly`×52, `biweekly`×26, `monthly`×12, else ×1, the same list as `annualise` in `packages/ai/src/tools/salary-helpers.ts`. |

The title term is a score, not a filter, so the query is a sequential scan with a top-N sort. A review measured 143 ms at offset 0 on 39k synthetic rows.

- [ ] **Step 1: Write failing integration tests:**
  - `ranks unscored jobs by profile match`: user skills `["Go"]`, headline "Go engineer", `remotePreference: "remote"`. "Senior Go Engineer" (skills `["go"]`, remote) ranks above "Sales Associate".
  - `scored jobs stay above any match`.
  - `matches a headline with punctuation`: headline `"C++ & Node.js | Lead!"` returns 200 rows, and a "Node.js Developer" job scores above an unrelated one.
  - `ranks by date when the profile has no terms`: `profileEmpty` is true and the order equals Task 1's.
  - `ignores a skills value that is not an array`: a job with `skills = 'null'::jsonb` does not fail the query.
  - `matches a location part`: a preference of `"Berlin, Germany"` matches city "Berlin".
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS. Also run `EXPLAIN ANALYZE` on the list query and put the time in the commit message (a seeded sanity check, not a production number).
- [ ] **Step 5: Commit** `feat(jobs): rank Best for me by profile match before any evaluation`, together with Task 2.
  - web-ui.md: one line with the order and weights, plus the test names.
  - deviations.md: a row (upstream ranks unscored jobs by date only).
  - e2e: `recommended.authed.spec.ts` asserts `profileEmpty` is a boolean. Its scored-first assertions still hold.

### Task 4: Label unscored jobs and an empty profile (fix D)

**Files:**
- Modify: `apps/web/components/canvas/job-card.tsx`, `apps/web/components/canvas/jobs-canvas.tsx`, `apps/web/app/(dashboard)/jobs/page.tsx`
- Test: `apps/web/lib/__tests__/job-card-fit.test.ts`, `apps/web/lib/__tests__/jobs-canvas-best-for-me.test.ts` (create)

**Interfaces:**
- Consumes: `matchScore` and `profileEmpty` from Task 3.
- Produces:
  - `JobCardData.matchScore?: number`. Only the Best for me list sets it, so "is a Best for me card" means `matchScore !== undefined`.
  - The `JobsCanvas` prop `bestForMeNote?: { text: string; href?: string } | null`.

- [ ] **Step 1: Write failing tests:**
  - `shows Not scored yet with an Evaluate button on an unscored Best for me card`: with `{ matchScore: 40, fitBand: null }`, the button `Evaluate: <title>` calls `setInitialPrompt("Evaluate how well the job with ID <id> fits me", true)` and pushes `/dashboard`.
  - `shows no Not scored label in search results`: with `matchScore` undefined, there is no label.
  - `shows the empty-profile note`: `{ text: "Add skills and preferences to your profile to rank these jobs.", href: "/profile" }` renders a link.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** One `handleEvaluate` serves both "Evaluate" and "Evaluate again". The page passes the note when `profileEmpty`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(jobs): label unscored Best for me jobs and an empty profile`. Update the web-ui.md bullet.

### Task 5: The automatic-evaluation setting (C, toggle)

**Files:**
- Modify: `apps/web/lib/api-schemas.ts` (`autoEvaluateBestForMe: z.boolean().optional()` in `userPreferencesSchema`), `apps/web/app/(dashboard)/settings/page.tsx`
- Create: `apps/web/components/settings/best-for-me-card.tsx`
- Test: `apps/web/lib/__tests__/best-for-me-card.test.ts`, `apps/web/lib/__tests__/api-schemas.test.ts`

**Interfaces:**
- Produces: `BestForMeCard({ initialEnabled: boolean; paymentsEnabled?: boolean })`.
  - It PATCHes `/api/user/settings` with `{ preferences: { autoEvaluateBestForMe } }`, using the optimistic mutate and rollback of `AIModelCard`.
  - The settings page passes `initialEnabled={prefs?.autoEvaluateBestForMe === true}` and `paymentsEnabled={PAYMENTS_ENABLED}` (`apps/web/lib/payments.ts`).

Copy (exact):
- Card title "Best for me".
- Switch label "Score my top jobs automatically".
- Help text "When on, opening Best for me evaluates up to 5 of your best-matching unscored jobs in the background, at most 20 a day. Each evaluation is an AI call; without Pro each one also counts toward your 10 evaluations a day." When `paymentsEnabled`, append " Each evaluation uses credits."

- [ ] **Step 1: Write failing tests:**
  - `settings accept autoEvaluateBestForMe as a boolean only`.
  - `is off by default and saves the change`: a failed PATCH reverts the switch and shows the toast.
  - `the switch has an accessible name`: `getByRole("switch", { name: "Score my top jobs automatically" })`.
  - `mentions credits only when payments are on`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** a native `<input type="checkbox" role="switch">` inside a `<label>`; `packages/ui` has no Switch. Place the card after `AIModelCard`, with `id="best-for-me"`.
- [ ] **Step 4: Run** the new tests and `save-preferences-shape.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(settings): add the Best for me automatic evaluation toggle, off by default`. Update web-ui.md.

### Task 6: Evaluate the top unscored jobs (C, server)

**Files:**
- Create: `apps/web/app/api/user/recommended-jobs/evaluate/route.ts`
- Modify: `packages/ai/src/rate-limit.ts` (add `checkAutoEvaluationLimit(userId)`: prefix `auto-evaluate`, `AUTO_EVALUATIONS_PER_DAY = 20`, one day; export it from `packages/ai/src/index.ts`), `packages/ai/src/rate-limit.test.ts`
- Test: `apps/web/lib/__tests__/recommended-jobs-evaluate-route.test.ts`

**Interfaces:**
- Consumes:
  - `selectBestForMe(userId, { limit: BATCH_EVAL_MAX_CONCURRENCY, offset: 0, unscoredOnly: true })`.
  - `checkSubscription(userId).isActive`.
  - `checkEvaluationLimit` and `checkAutoEvaluationLimit`.
  - `runBatchEvaluate` from `@ever-hust/triggers/work`, and `after` from `next/server`.
- Produces: `POST /api/user/recommended-jobs/evaluate`, no body. Every answer is 200 except `202 { started: true, jobIds }`, so the client reads only `reason`. In this order:
  1. `requireSessionUser`, then `applyRateLimit(userId, "authenticated")`.
  2. Read the preference. When it is not `true`: `{ started: false, reason: "off" }`.
  3. Synchronously, before any await: if the module-level `inFlight: Set<string>` has the user, answer `reason: "in_flight"`; otherwise add the user. Comment: `shortcut: per pod, like the in-memory limiters; a second pod may pick the same jobs (the upsert keeps one row), move to Redis with them`. Everything from here runs inside `try { … } finally { if (!scheduled) inFlight.delete(userId) }`.
  4. `selectBestForMe(...)`. No rows: `reason: "nothing"`.
  5. For each job in rank order, consume `checkAutoEvaluationLimit`, plus `checkEvaluationLimit` when not paid. Stop at the first refusal. Zero allowed: `reason: "limit"`.
  6. `scheduled = true`, then `after(() => runBatchEvaluate({ userId, jobIds }).catch(logRunFailure).finally(() => inFlight.delete(userId)))`, and answer `202 { started: true, jobIds }`.
  - `logRunFailure` logs `[best-for-me] auto-evaluate failed:` with the error's message, and the `cronStatus` when present (`CronWorkError` for a partial run, `CronInputError` 402/404). Never the job text.

- [ ] **Step 1: Write failing tests.**
  - Mock `next/server` as `{ ...jest.requireActual("next/server"), after: (fn) => captured.push(fn) }`.
  - Mock `../best-for-me`, `@ever-hust/ai`, `@ever-hust/triggers/work`, `../subscription-gate`, `../get-session-user`, `../rate-limit` and `@ever-hust/db` (the preference read).
  - Tests:
    - `answers off when the setting is not on`: nothing selected or consumed.
    - `starts on the top unscored jobs`: paid user, ids `[9,8,7,6,5]`, answers 202. The captured callback calls `runBatchEvaluate({ userId: "user-1", jobIds: [9,8,7,6,5] })`.
    - `counts nothing when no job is left`: `reason "nothing"`, no limit consumed.
    - `evaluates nothing past the daily limit`: unpaid, and `checkEvaluationLimit` allows 2, giving `[9,8]`. Allowing 0 gives `reason "limit"` and nothing scheduled.
    - `applies the automatic cap to paid users`: `checkAutoEvaluationLimit` allows 1, giving `[9]`.
    - `refuses a second run while one is in flight`.
    - `clears the in-flight mark when the select throws`: the next POST starts.
    - `clears the in-flight mark when the run fails`: `runBatchEvaluate` rejects with a `CronWorkError`.
  - `rate-limit.test.ts › checkAutoEvaluationLimit allows 20 a day on its own counter`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** with payments on and off. Expected: PASS.
- [ ] **Step 5: Commit** `feat(jobs): evaluate the top unscored Best for me jobs when the user opts in`.
  - `api-routes.md`: the free-tier line gains automatic evaluation.
  - `ai-chat.md` ("Tool model calls"): this route uses the batch billing and both limits.
  - deviations.md: extend the row.

### Task 7: Start and follow automatic evaluation from the Jobs page (C, client)

**Files:**
- Modify: `apps/web/app/(dashboard)/jobs/page.tsx`, `apps/web/components/canvas/jobs-canvas.tsx`
- Create: `apps/web/hooks/use-auto-evaluate.ts`
- Test: `apps/web/lib/__tests__/use-auto-evaluate.test.ts`, `apps/web/lib/__tests__/jobs-page-best-for-me.test.ts` (create)

**Interfaces:**
- Consumes: Task 6's answers, `autoEvaluate` from the list response (Task 3), and `bestForMeNote` (Task 4).
- Produces: `useAutoEvaluate({ active: boolean; scoredIds: ReadonlySet<number>; onProgress: () => void }): { note: string | null }`.
  - `active` is true in `best_for_me` mode once the first page has loaded with `autoEvaluate: true`.
  - It POSTs once per activation.
  - On 202 it calls `onProgress` every 15 s. It stops once every returned id is in `scoredIds` or after 12 polls. A failed evaluation never gets a score, so that run uses all 12 polls.
  - `note`:
    - `"Scoring your top N jobs…"` while it runs.
    - `"Daily evaluation limit reached."` for `reason "limit"`.
    - `null` otherwise.
  - The page's `onProgress` reloads the first page only while one page is loaded (`pageRef.current === 1`).

- [ ] **Step 1: Write failing tests** (fake timers, mocked `fetch`):
  - `posts once and polls until the jobs are scored`.
  - `stops after 12 polls`.
  - `does nothing when inactive`.
  - `shows the limit note`.
  - `jobs-page-best-for-me.test.ts › appends without duplicates`: "Load more" returns a job already shown, and it renders once.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the hook and wire it in.
  - `handleLoadMore` appends with an id-dedupe (`page.tsx:115`).
  - The empty-profile note wins over the scoring note.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Live check** on the local stack (`docker compose up -d --build assay-web` from `~/dev/washplant`) with the `chrome-devtools-mcp:chrome-devtools` skill:
  - With the toggle off, no POST.
  - With it on, one POST, and bands appear within the polling window.
  - The console stays clean.
  - Close the page.
- [ ] **Step 6: Commit** `feat(jobs): run and follow automatic Best for me evaluation`. Add e2e `recommended.authed.spec.ts › does not start evaluation with the setting off` (`reason "off"`). When everything is released, mark this plan finished and move it to `plans/completed/`.
