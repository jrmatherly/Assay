# Best for me: the six deferred minors and expired jobs (research, 2026-12-08)

Read-only. Repo at `258821d` (develop, v0.3.13 + plan move). No tracked file edited. Local DB numbers are from
`perf_test` (48,000 synthetic jobs, `perf-user`, read-only connection: `default_transaction_read_only=on`).
Bench script: `bfm-bench.ts` in the subagent scratchpad (captures `selectBestForMe`'s own SQL through
`$client.unsafe`, then times it with a predicate injected).

The six items come from the session handoff ("Six deferred Best for me minors"); item g from
the session handoff and `docs/superpowers/plans/completed/2026-12-06-best-for-me-ranking.md:29`.

Test environment fact that shapes every UI fix: Jest runs in Node with no jsdom or Testing Library
(`apps/web/lib/__tests__/jobs-canvas-best-for-me.test.ts:3`, renders to static markup). The page
(`apps/web/app/(dashboard)/jobs/page.tsx`) has no unit test. The repo pattern is to pull logic into a pure
module and test that (`apps/web/lib/auto-evaluate.ts` + `auto-evaluate.test.ts`). The fixes below follow it.

## Summary

| Item | Real today? | User impact | Fix size |
|---|---|---|---|
| a. Token use at the limit | Yes, three ways | Low to medium (cost and lost free evaluations) | Small, route only |
| b. Load more dropped by a reload | Yes (race) | Low (rare, list jumps back to 25) | Small, with c/f |
| c. `isScored` one poll late | Yes | Low (note 15 s too long, one extra reload) | Small, with b/f |
| d. Refs written during render | Yes; current lint does not flag it, react-hooks v7 does | None observed today | Small, but it is a repo-wide pattern |
| e. Title all-or-nothing, `%US%` substring | Yes, both | Medium (ranking quality) | Medium (title), small (location) |
| f. Failed reload toasts every 15 s | Yes | Low to medium (12 error toasts in 3 min when the API is down) | Small, with b/c |
| g. Expired jobs in Best for me | Yes; scored expired jobs sit at the top forever | Medium | Small, no index needed |

Recommended plan shape: one commit for g (server, integration-tested), one for a (route), one for b+c+f
(one reload contract between page and `runAutoEvaluate`), one for e-location, one for e-title, and d either
folded into the b/c/f commit for the two files named, or a separate repo-wide lint bump.

---

## a. Auto-evaluation token use at the limit

**Limits involved** (`packages/ai/src/policy/limits.ts:14,17`, `packages/ai/src/rate-limit.ts:150-164`):
- `AUTO_EVALUATIONS_PER_DAY = 20`, key `auto-evaluate`, applies to everyone including paid.
- `EVALUATIONS_FREE_PER_DAY` (`FREE_LIMITS.evaluationsPerDay`, 10), key `evaluate`, shared with the chat,
  applies only without paid access.
- `BATCH_EVAL_MAX_CONCURRENCY = 5`: at most 5 jobs per POST.
- Both are sliding windows (Upstash when `UPSTASH_REDIS_REST_URL` is set, else per-pod memory). A refused
  check does not consume (memory: `rate-limit.ts:40-42`; Upstash's sliding-window script also refuses without
  incrementing).

**What happens at the limit** (`apps/web/app/api/user/recommended-jobs/evaluate/route.ts:48-55`): the loop
consumes the auto token first, then the free token:

```ts
for (const { id } of rows) {
  if (!(await checkAutoEvaluationLimit(userId)).allowed) break;   // consumed
  if (!paid && !(await checkEvaluationLimit(userId)).allowed) break; // refused -> the auto token above is wasted
  jobIds.push(id);
}
```

Confirmed problems:

1. **A wasted auto token per open once the free limit is reached.** A free user (or a guest; with payments
   off every signed-in non-guest is "paid", `.claude/rules/api-routes.md`) who has used the 10 free
   evaluations gets `reason: "limit"`, but each Best for me open still spends one auto token (line 51 passes,
   line 52 refuses). Ten opens drain 10 of the 20 auto tokens with nothing evaluated. Since both windows slide,
   the drained auto cap can block automatic evaluation later when free tokens have come back. Reproduction:
   the route test harness (`recommended-jobs-evaluate-route.test.ts:34`, `allow(n)`) with `mockLimit = allow(0)`
   shows `mockAutoLimit` called once and `allowed: true` returned, with `reason: "limit"`.
   Flipping the order only moves the waste to the free token, which the chat then loses (worse).
2. **Tokens and LLM calls spent on jobs that fail.** The route doc says it (`route.ts:19-20`: "spent when a
   job is picked, not when it succeeds"). A job whose evaluation fails gets no `evaluations` row
   (`packages/triggers/src/work/batch-evaluate.ts`, `failed` list), so `unscoredOnly` picks it again on the
   next open (`apps/web/lib/best-for-me.ts:31`). A job that fails deterministically is re-evaluated on every
   open until the auto cap (20/day) is gone. Each attempt is a real model call (up to 2 validation attempts ×
   3 SDK tries per `batch-evaluate.ts:18`), billed by the provider even when no result is saved.
3. **Out of credits burns the limits.** With payments on and `CREDITS_ENFORCED=true`, `runBatchEvaluate`
   throws `CronInputError("Out of credits.", 402)` (`batch-evaluate.ts`, metered branch) after the route
   already consumed up to 5 auto and 5 free tokens. Two opens use a free user's 10 daily chat evaluations
   with nothing evaluated. Not reachable while payments are off.

**Cost exposure:** at most 20 automatic evaluations per user per day (plus retries inside each), and only for
users who turned the setting on (off unless `true`, `best-for-me.ts:137`). With payments off nothing is metered
(`metered = !isByok && paymentsEnabled()`), so the platform pays all of it. Prompt size is bounded (3,000
description characters, `packages/ai/src/tools/evaluate-job.ts:134`; 40 skills; 800-char CV summary). Worst
case per user per day ≈ 20 × (one structured call, a few thousand input tokens), up to 6× that on failure
retries. The real multiplier is item 2: a failing job turns every open into paid calls with no result.

**Smallest fix:**
- Peek, then consume. Add `peekEvaluationLimit` and `peekAutoEvaluationLimit` (the private `peekRateLimit`
  already exists, `rate-limit.ts:104`). `n = min(rows.length, autoRemaining, paid ? Infinity : freeRemaining)`;
  if `n === 0` answer `limit` having consumed nothing; else consume `n` of each, keeping the existing `break`
  as the guard for a concurrent chat spend.
- Skip jobs that failed today: a per-user in-memory `Map<userId, {jobIds:Set, until}>` filled from
  `runBatchEvaluate`'s `failed` and `interrupted` lists (the `.catch` gets a `CronWorkError` carrying the full
  result), passed to `selectBestForMe` as `excludeIds`. Same `shortcut:` as `inFlight` (per pod). Optional,
  but it is what bounds the cost.
- Credits: in the route, when metered and `CREDITS_ENFORCED`, check `getCreditBalance` before consuming and
  answer `reason: "credits"`. Only matters once payments are on; can be deferred.

**Tests** (`apps/web/lib/__tests__/recommended-jobs-evaluate-route.test.ts`):
- "spends no automatic token past the daily limit": free user, free `allow(0)`, auto `allow(20)` → `limit`,
  zero auto tokens taken. Today fails (one taken).
- "takes as many automatic tokens as jobs it starts": free `allow(2)` → `jobIds.length === 2` and auto tokens
  taken `=== 2`. Today 3.
- "skips a job that failed today": first run's `runBatchEvaluate` rejects with a `CronWorkError` whose
  `failed` holds job 9 → the second POST's `selectBestForMe` is called with `excludeIds` containing 9.

---

## b. "Load more" dropped by a reload

**Confirmed race.** `page.tsx`:
- The poll's reload is gated only by `pageRef.current === 1` at the moment it is requested (`page.tsx:109-111`).
- The reload runs in the load effect (`page.tsx:45-92`), and on success sets `jobs` to page 1 and
  `pageRef.current = 1` (`page.tsx:76,81`). It never checks whether a "Load more" finished meanwhile, and
  `handleLoadMore` never aborts it (`page.tsx:119-168` aborts only `loadMoreAbortRef`).
- Infinite scroll is the only trigger and it is off while `isLoading` (`components/canvas/jobs-canvas.tsx:152`),
  so a load-more cannot start during a reload. The other order can happen.

Sequence: user scrolls to the end → `handleLoadMore` starts (isLoading true, `pageRef` still 1) → a 15 s poll
fires → `onProgress` sees page 1 and bumps `reloadTick` → load-more resolves: page 2 appended, `pageRef = 2`
(`page.tsx:153-155`) → reload resolves: `setJobs(page 1)`, `pageRef = 1`. The user's 25 extra jobs vanish and
the list jumps. Since `pageRef` is back to 1, polling continues and can repeat. A side effect: load-more's
`finally` sets `isLoading(false)` while the reload is still pending (`page.tsx:164-166`).

**Likelihood:** only while an auto-evaluation run is polling (≤ 12 × 15 s), and only when a load-more is in
flight at a poll tick: about request latency / 15 s, a few percent of load-mores in that window. Low impact.

**Smallest fix** (together with c and f, see "One reload contract" below): the reload is skipped while a
load-more is pending, and its result is dropped if `pageRef.current > 1` when it lands.

**Test:** a pure helper, e.g. `applyReload({ pageAtStart, pageNow, loadMorePending })` in
`apps/web/lib/job-list.ts`, with `job-list` cases in `auto-evaluate.test.ts`: "drops a reload that lands after
Load more" (pageAtStart 1, pageNow 2 → false) and "skips a reload while Load more is pending".

---

## c. `isScored` read one poll late

**Confirmed.** `runAutoEvaluate` awaits `onProgress()` then calls `isScored` (`apps/web/lib/auto-evaluate.ts:35-36`).
The page's `onProgress` only bumps state and returns `undefined` (`page.tsx:109-111`); the hook passes it
through (`hooks/use-auto-evaluate.ts:33`). The fetch has not started when `isScored` runs, so it reads
`jobsRef.current` from the previous reload (`page.tsx:102-107`).

Effect: scores that land before poll N are seen at poll N+1. The "Scoring your top 5 jobs…" note stays 15 s
longer and one extra reload runs. On the last poll (12th) the final reload is never checked (harmless, the note
clears anyway).

Why the tests miss it: the harness models `onProgress` as a promise that completes the reload
(`auto-evaluate.test.ts:18,29-31`), which the page's real `onProgress` is not.

**Smallest fix:** make `onProgress` resolve with the reload's own rows: `onProgress: () => Promise<{ id:
number; fitBand: string | null }[] | null>` (null = reload skipped or dropped, see b), and `isScored(jobIds,
rows)` reads those rows. Page side: the reload becomes a function (`reloadFirstPage(signal)`) that fetches,
applies (if `applyReload` allows) and returns `data.jobs`; the effect keeps the initial load.

**Test** (`auto-evaluate.test.ts`): "checks the reload's own rows": `onProgress` resolves with rows where both
ids have a `fitBand` → one `onProgress` call, notes `["Scoring…", null]`. Keep "stops after 12 polls".

---

## d. Refs written during render

**Confirmed in code:** `page.tsx:94-97` (`jobsRef.current = jobs; hiddenRef.current = hiddenJobIds;`) and
`hooks/use-auto-evaluate.ts:21-22` (`callbacks.current = { isScored, onProgress }`).

**Lint today:** `packages/eslint-config/package.json:19` pins `eslint-plugin-react-hooks ^5.2.0` (installed
5.2.0), recommended rules only (`packages/eslint-config/next.js`). `pnpm exec eslint` on both files: no issues.
No React Compiler (`next.config.ts` has no `reactCompiler`, no babel plugin). React 19.2.4.

**With react-hooks v7** (scratch install, same files, recommended config): 3 × `react-hooks/refs` "Cannot update
ref during render" at `page.tsx:95`, `page.tsx:97`, `use-auto-evaluate.ts:22`. Across `apps/web/{app,components,
hooks}` v7 reports 16 `refs`, 29 `set-state-in-effect`, 2 `static-components`, 1 `immutability`. `refs` hits 8
files: jobs page, `chat-panel.tsx`, `favorite-button.tsx`, `use-auto-evaluate.ts`, `use-keyboard-shortcuts.ts`,
`use-local-storage.ts`, `use-realtime-jobs.ts`, `use-retry.ts`. So it is a repo-wide pattern, not specific to
Best for me.

**Impact:** none observed. The risk is a render React discards (a transition, Suspense retry): the ref then holds
values that never committed. Here that could mean `isScored` or the load-more offset reads a `jobs` list that
was never shown. Practically very unlikely on this page.

**Smallest fix for the two files:**
- `use-auto-evaluate.ts`: React 19.2's `useEffectEvent` for `isScored`/`onProgress` (stable in 19.2, unused in
  the repo so far), or assign `callbacks.current` in a `useLayoutEffect` with no deps.
- `page.tsx`: with the reload contract from c, `isScored` no longer reads `jobsRef`. `handleLoadMore` can read
  `jobs`/`hiddenJobIds` through a functional `setJobs` or keep refs assigned in `useLayoutEffect`.

**Test:** none behavioural. Proof is lint: either bump `eslint-plugin-react-hooks` to v7 (16+29+3 findings to
clear first, a separate chore) or, smaller, keep v5 and state in the plan that the two files pass v7's
`react-hooks/refs` (one-off check, as done here).

---

## e. The title signal is all-or-nothing, and `%US%` matches substrings

**Title.** `profileMatchScore` gives 35 or 0 (`apps/web/lib/best-for-me.ts:206`). With no target roles the
headline query turns every `&` into `|` (`best-for-me.ts:249-253`), so one shared word earns all 35 points.
On `perf_test`, headline "Software Engineer": 9,672 of 48,000 titles (20%) get 35 points, 1 holds both words.
Matches include "Accountant Engineer Infrastructure" and "Marketing Software Support". Target roles need every
word of one role (`best-for-me.ts:254-264`), which is sound; the problem is the headline fallback, which every
user without `targetRoles` gets. The earlier plan already named this follow-up
(`docs/superpowers/plans/completed/2026-12-07-preferences-follow-ups.md:215`).

**Location.** `best-for-me.ts:218-222`: each preferred location becomes `%<loc>%` and is matched with `ilike`
against city, state and country. `matchProfile` keeps any part of 2+ characters (`lib/match-profile.ts:76-80`),
so "US", "UK", "CA", "NY" are typical. `%US%` matches Austin, Houston, Columbus, Brussels, Australia, Belarus,
Cyprus. On `perf_test` (synthetic locations) 16,471 jobs match "US", 7,160 of them with a non-US country (e.g.
"Austin, UK", "Austin, Germany", "Austin, India"). `%CA%` matches Chicago, Jamaica, Africa; `%NY%` Albany,
Sunnyvale, Germany.

**Smallest fixes:**
- Location: whole-word match, `~* ('\m' || <regex-escaped loc> || '\M')` instead of `ilike '%loc%'`, plus a
  short alias list in `matchProfile` (US/USA/United States, UK/GB/United Kingdom), since whole-word "US" no
  longer reaches "USA" the way the substring did. Cost on `perf_test`: 3 ilike patterns 30 ms vs 5 regex
  patterns 34 ms on the bare scan (the full query runs this inside the existing seq scan). Needs a read-only
  production check of the stored country spellings first (`select location_country, count(*) ... group by 1
  order by 2 desc limit 40`).
- Title (headline only): partial credit, `round(35 × matched words / headline words)`. Keep it indexed the way
  `text_hits` does: one `jobs_title_search_idx` lookup per headline lexeme (unnest the lexemes, `@@
  to_tsquery(lexeme)`), `count(distinct lexeme)` per id, so `title_hit` becomes `(id, hits)` and the term reads
  `35 * hits / n`. Roles stay all-words. Needs the `perf_test` timing (budget 250-300 ms; today ≈ 110 ms).

**Tests** (`apps/web/lib/__tests__/best-for-me.integration.test.ts`, real Postgres):
- "a location matches whole words": preference "US"; jobs at "Austin, UK" (0 location points), "Austin, USA"
  and "Remote, United States" (10).
- "a headline earns title points by the share of its words": headline "Software Engineer"; titles "Software
  Engineer" (35), "Support Engineer" (18), "Accountant" (0).

---

## f. A failed reload toasts every 15 s

**Confirmed.** Each poll reloads through the same effect as a user load; its `catch` always toasts
(`page.tsx:83-85`). `runAutoEvaluate` does not know the reload failed (it returns `void`) and keeps polling, up
to 12 times (`auto-evaluate.ts:32-37`). With the API down or a pod restarting, the user gets an error toast
every 15 s for up to 3 minutes. A 429 adds a second toast from `RateLimitInterceptor` (deduped only to one per
5 s, `components/shared/rate-limit-interceptor.tsx:10`). The list itself stays as it was.

**Smallest fix:** background reloads never toast; a failed one ends the run. With the contract from c,
`reloadFirstPage` throws on `!res.ok`, and `runAutoEvaluate` catches a rejected `onProgress`, clears the note
and stops (or tolerates one failure and stops on the second, if a single blip should not end the run).

**Test** (`auto-evaluate.test.ts`): "stops after a failed reload": `onProgress` rejects → called once, last note
`null`, no throw out of `runAutoEvaluate`.

### One reload contract for b, c and f

```
runAutoEvaluate deps:
  onProgress: () => Promise<Row[] | null>   // the reload's rows; null = skipped/dropped (b); rejects = failed (f)
  isScored: (jobIds, rows) => boolean       // reads the rows it was given (c)
page:
  reloadFirstPage(): skip if loadMorePending or pageRef > 1; fetch; drop if pageRef > 1 on arrival; no toast
```

---

## g. Expired jobs in Best for me (operator decision: exclude them)

**How "expired" is represented** (`packages/db/src/schema/jobs.ts`):
- `expires_at timestamp` (line 69), from Trommel's `expiresAt` (`packages/triggers/src/map-job.ts:56`).
- `liveness text`, `"active" | "expired" | "uncertain"` (line 74), from Trommel's `liveness.state`
  (`map-job.ts:58`). Opt-in per request and off by default (`packages/jobs-api/src/index.ts:69-70,299-303`),
  so in production it is probably null on most rows (to check, below).
- The UI's definition is `computeFreshness` (`apps/web/lib/freshness.ts:45-54`): expired when `liveness =
  'expired'`, else when `expires_at < now`. `uncertain` is shown as "Unverified" and never hidden (spec #4,
  `freshness.ts:8-9`). "Stale" (posted > 45 days) is a badge, not expiry.
- No index on either column (`jobs.ts:85-102`).

**Can Best for me return expired jobs today? Yes.** `selectBestForMe`'s `where` (`best-for-me.ts:24-32`) leaves
out only hidden jobs (and scored ones for `unscoredOnly`). It even selects `expiresAt` and `liveness` for the
badge (`best-for-me.ts:105,110`).

**Worse for scored jobs:** scored jobs sort first (`fit_score desc nulls last`, `best-for-me.ts:71`), and the
daily cleanup never deletes a job an evaluation references: every delete carries a `NOT EXISTS` guard per
referencing column, including `evaluations` (`packages/triggers/src/work/cleanup.ts:26-33`), and it defaults to
`dry-run` anyway (`cleanup.ts:41-44`). So an evaluated job that expires stays at the top of Best for me forever,
above every live unscored job. The automatic evaluation also picks expired jobs (`route.ts:40-44` uses the same
`where` with `unscoredOnly`), paying for evaluations of postings that are gone.

**Other surfaces exclude nothing either:** `GET /api/jobs/search` (`apps/web/app/api/jobs/search/route.ts:59-61`,
hidden jobs only), the chat's `searchJobs` (`packages/ai/src/tools/search-jobs.ts:104-149`, selects the columns
at 177-181 for the badge), and `/api/v1/jobs` (`apps/web/app/api/v1/jobs/route.ts:68-108`). They label with the
"Expired" badge (`components/canvas/job-card.tsx:341`). So there is no existing exclusion to be consistent with;
the consistent thing is to use `computeFreshness`'s definition in SQL, as one shared helper the other surfaces
could adopt later.

**Should already-evaluated expired jobs disappear? Yes.** They are the case that hurts (pinned at the top), the
operator's rule has no exception for them, and nothing is lost: the evaluation row stays, the job stays reachable
from `/jobs/[id]`, applications and favorites. `total` drops with them because the count uses the same `where`.

**Smallest change:**
- `packages/db/src/job-sql.ts` (or beside `skill-sql.ts`): `jobNotExpired(now: Date): SQL` =
  `(liveness is null or liveness <> 'expired') and (expires_at is null or expires_at >= now)`. A `now` parameter,
  not `now()`, as `cleanup.ts:161` does, so tests pin it. Exported from `@ever-hust/db`.
- `best-for-me.ts:24`: add `jobNotExpired(new Date())` to `where`. That covers the page, the count and
  `unscoredOnly` (so the auto-evaluate route stops picking them).
- Doc: `.claude/rules/web-ui.md` Best for me bullet ("Jobs the user hid are left out" → "and expired jobs");
  `docs/upstream-review/deviations.md` row if upstream's Best for me keeps them.

**Performance on `perf_test`** (7 warm runs, median of the middle 5; all 48,000 rows have both columns null, the
worst case for filtering since nothing is excluded and every row is checked):

| Query | Before | After |
|---|---|---|
| Ranking page (`limit 25`) | 112 ms | 108 ms (noise) |
| Count | 3 ms | 20 ms |

The page plan keeps its shape; the predicate becomes a `Filter` on the existing `Seq Scan on jobs`. The count
loses its cheap path and scans the heap (13,577 pages, about 6,360 read from outside shared buffers per run). The
two run in parallel (`Promise.all`, `best-for-me.ts:80`), so the response time stays the page's ≈ 110 ms, inside
the 250-300 ms budget. No index is needed: the columns are read for every row the ranking already scans, and
`now` cannot go in a partial-index predicate. Revisit only if production shows the count above the page.

**Tests** (`apps/web/lib/__tests__/best-for-me.integration.test.ts`):
- "leaves out expired jobs": jobs with `liveness = 'expired'`, with `expires_at` yesterday, a scored one with
  `expires_at` yesterday, one `uncertain`, one with `expires_at` tomorrow → rows and `total` hold only the last
  two; the scored expired job is not first.
- "does not pick an expired job to evaluate": `unscoredOnly` skips it.
- E2E: the seed marks every 11th job `liveness = 'expired'` (`packages/db/src/seed.ts:1215`) and dates
  `expires_at` 30-60 days after posting (≤ 30 days ago), so `tests/e2e/authed/recommended.authed.spec.ts` keeps
  passing (job 2, score 95, is `i = 1`, active); job 1 (`i = 0`) becomes excluded, which no spec asserts on in
  Best for me.

**Production checks to run first (read-only, through home-cluster):**
```sql
select count(*) total,
       count(*) filter (where expires_at is not null) has_expiry,
       count(*) filter (where expires_at < now()) expired_by_date,
       count(*) filter (where liveness = 'expired') expired_by_liveness
from jobs;
select count(*) from evaluations e join jobs j on j.id = e.job_id
where j.liveness = 'expired' or j.expires_at < now();
```
If `expires_at` and `liveness` are mostly null in production, the change is correct but removes little; then the
"stale" rule (no refresh for N days, Trommel's Phase H item in the session handoff) is the real lever,
and that is a separate decision.

## Open questions (recommended answer)

1. Item a: skip failed jobs for the day too, or only fix the token order? → Both; the skip is what bounds cost.
2. Item a: credits check in the route now? → Defer until payments go on.
3. Item d: bump react-hooks to v7 repo-wide? → Separate chore; fix only the two Best for me files now.
4. Item e: location aliases list size? → US and UK only, after the prod country-spelling query.
5. Item e: partial title credit for target roles too? → No; headline only.
6. Item f: stop on the first failed reload or the second? → First; simplest, and the next open restarts it.
7. Item g: also exclude "stale" (old, unrefreshed) jobs? → No, not in this change; needs its own decision.
