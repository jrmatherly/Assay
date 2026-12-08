# Deferred chores: evidence and recommendations (2026-12-08)

Research for the open-decisions plan's "Not in this plan" list (`docs/superpowers/plans/completed/2026-12-07-open-decisions.md`).
Read-only: registry lookups, the Sentry migration guide, a react-hooks v7 lint run from a scratch install outside the
repo, and the local test databases. No production access.

| # | Item | Recommendation |
| --- | --- | --- |
| 1 | `@sentry/nextjs` 10 → 11 | **Do now**, as a small task that replaces E2's `@sentry/bundler-plugins>glob` override. Sentry is not running in this app, so v11's behaviour changes don't reach users yet. |
| 2 | `eslint-plugin-react-hooks` 5.2 → 7.1 | **Do as one chore after R2's task lands.** Fix `refs`, `static-components`, `immutability` and `void-use-memo` (about 18 findings). Turn `set-state-in-effect` **off** with a named trigger. Defer the React Compiler. |
| 3 | Evaluation description slice (3,000 chars) | **Defer, with a production length query as the trigger.** Cost is simple arithmetic and D3 isn't needed for it. The open question is whether the text past 3,000 matters, and deal-breakers make it matter (see §3). |
| 4 | React vs "React Native" in search terms | **Defer.** About one day of work plus an operator-run rewrite of about 50,000 rows. Reopen on a user report, a production count over the threshold in §4, or the next change that rewrites `job_search_terms` anyway. |

---

## 1. `@sentry/nextjs` 10.x → 11.x

### Versions (npm, 2026-12-07)

- Installed: `^10.27.0` in `apps/web/package.json:51`, resolved to 10.78.0 in `pnpm-lock.yaml`.
- Latest: **11.24.0** (published 2026-12-07). 11.0.0 shipped 2026-09-23, so v11 is about 11 weeks old and has had 24 minors. v10 still gets releases (10.78.0 shipped 2026-10-28), so we are not pushed to move.
- 11.24.0 peers: `next ^14 || ^15 || ^16.0.0-0` (we pin 16.4.6). Engines: Node `>=23.2.0` covers our Node 26. TypeScript must be ≥ 5.0.4.

### How this repo uses Sentry

- `next.config.ts` wraps the config in `withSentryConfig(configWithIntl, { org, project, authToken, silent: true })`, imported from `@sentry/nextjs`. That is the only Sentry API this code calls.
- `sentry.client.config.ts`, `sentry.server.config.ts` and `sentry.edge.config.ts` call `Sentry.init`, but **none of them is loaded**. The build is Turbopack, nothing imports them, and `instrumentation.ts` registers only the startup checks, `ensure-columns` and Langfuse. The comment above `withSentryConfig` says the same. There is no `instrumentation-client.ts` and no `onRequestError` export.
- `release-image.yml:138` and `.deploy/web/Dockerfile` pass only `NEXT_PUBLIC_SENTRY_DSN`. No `SENTRY_AUTH_TOKEN` reaches the build, so `withSentryConfig` doesn't upload source maps either. In practice the package does nothing at build or run time. Today it only adds dependencies and Dependabot alerts.

### v11 breaking changes that touch this repo (from the migration guide)

| Change | Effect here |
| --- | --- |
| `withSentryConfig` moved to `@sentry/nextjs/config` and is no longer exported from the root | **The only required code edit**: change the import in `next.config.ts` (verified: `./config` is in 11.24.0's `exports`). |
| Removed top-level `withSentryConfig` options (`disableLogger`, `autoInstrument*`, `reactComponentAnnotation`, …) | None used. We pass `org`, `project`, `authToken` and `silent`. |
| `skipOpenTelemetrySetup` replaced by `enableOpenTelemetrySetup` with the opposite meaning. On `@sentry/nextjs` it defaults to `true`, and Sentry no longer registers a provider when one already exists | Not used today. **Update the `next.config.ts` comment**, which names `skipOpenTelemetrySetup`. When Sentry is turned on alongside Langfuse's `NodeSDK`, set `enableOpenTelemetrySetup: false` (the guide's "setup 3"). |
| `sendDefaultPii` replaced by `dataCollection`, with **more permissive defaults** (cookies, HTTP bodies, GenAI inputs/outputs and DB query data are all on) | Doesn't apply while Sentry is off. Whoever turns Sentry on must set `dataCollection` explicitly: Assay sends CV text and chat through the AI SDK, and the default would send those to Sentry. |
| Span streaming is the default, `beforeSendTransaction`/`ignoreTransactions` do nothing, `attachStacktrace` defaults to true, browser sessions use `page` mode | Not used. The client config's `beforeSend` and `replayIntegration` still exist in v11. |
| Node ≥ 20.19, Next ≥ 14, React ≥ 17, Safari ≥ 15 | All met. |

### Turbopack and Next 16

v11 supports Turbopack builds: `reactComponentAnnotation` and `applicationKey` now apply to both bundlers, and Turbopack component annotation requires Next 16 or later. Nothing in the guide blocks `next build` with Turbopack on 16.4. A trial build was not run here, so the task must run one.

### Dependabot and E2

- `@sentry/bundler-plugins@11.24.0` depends on `glob ^14.0.6`, which is fixed. The bump therefore clears the Sentry path of glob alerts #222 and #216, and minimatch 10.2.6 under #219, with no override. The jest and test-exclude paths are separate and stay E2's job.
- It also unblocks a pin we keep on purpose. `deviations.md` holds `@opentelemetry/sdk-node` below 0.300 "until Sentry 11, because Sentry 10 caps `@opentelemetry/api` below 1.10". We checked: `@sentry/opentelemetry@10.78.0` peers `@opentelemetry/api >=1.9.0 <1.10.0`, and `@sentry/opentelemetry@11.24.0` peers `^1.9.0`. `sdk-node` 0.302.0 requires `api >=1.10.0 <1.11.0`.

### Recommendation: do now, in place of E2's Sentry override

Task spec:

- Files: `apps/web/package.json` (`@sentry/nextjs` `^11.24.0`), `apps/web/next.config.ts` (import from `@sentry/nextjs/config`; rewrite the comment to use `enableOpenTelemetrySetup: false` and say that `dataCollection` must be set explicitly when Sentry is turned on), `pnpm-lock.yaml`. In E2, drop the `"@sentry/bundler-plugins>glob"` override line.
- Leave out: turning Sentry on, the three `sentry.*.config.ts` files (they compile against v11 unchanged), and the `sdk-node` 0.302 bump. Keep that bump a separate follow-up: it moves `@opentelemetry/api` to 1.10, so the Langfuse span filter needs its own test run, and the `deviations.md` row must change with it.
- Verify: `pnpm install`, `pnpm check-types`, `pnpm lint`, `pnpm test`, `pnpm build` (Turbopack), and the image build. `pnpm why glob` must show no 13.x under `@sentry/*`.
- Risk: low. With no init loaded, the runtime changes in v11 have nothing to act on. The one build-time path is `withSentryConfig`'s Turbopack hook, which the build checks.
- Alternative, not recommended now: remove `@sentry/nextjs` entirely, since it is inert. That is a deviation from upstream with a recurring port cost. Raise it only if nobody plans to turn Sentry on.

---

## 2. `eslint-plugin-react-hooks` 5.2 → 7.x

### What v7 adds

Latest is **7.1.1**, which peers with ESLint 3–10. `recommended-latest` turns these on as errors: `static-components`, `use-memo`, `void-use-memo`, `preserve-manual-memoization`, `immutability`, `globals`, `refs`, `set-state-in-effect`, `error-boundaries`, `purity`, `set-state-in-render`, `config` and `gating`. It sets `incompatible-library` and `unsupported-syntax` to warn, and keeps `rules-of-hooks` (error) and `exhaustive-deps` (warn). These are the React Compiler's diagnostics, exposed as lint rules.

### Measured (scratch install of 7.1.1, `recommended-latest` merged into `packages/eslint-config/next.js`, run over all of `apps/web`)

| Rule | Findings | Files | Where |
| --- | --- | --- | --- |
| `set-state-in-effect` | 29 | 27 | Mostly fetch-on-mount (`setLoading` then fetch, e.g. `admin/jobs/page.tsx:90`), `mounted` flags for hydration (`theme-toggle.tsx`, `shared/theme-toggle.tsx`, `sidebar.tsx`), and syncing from storage or props (`use-local-storage.ts`, `confirm-dialog.tsx`, `chat-context.tsx`) |
| `refs` | 16 | 8 | `chat-panel.tsx` (5), `use-realtime-jobs.ts` (3), `jobs/page.tsx` (2), `favorite-button.tsx` (2), and one each in `use-auto-evaluate.ts`, `use-keyboard-shortcuts.ts`, `use-local-storage.ts` and `use-retry.ts`. R2's task fixes the 3 in `jobs/page.tsx` and `use-auto-evaluate.ts`, leaving **13 in 6 files**. |
| `static-components` | 2 | 2 | `login/page.tsx:210`, `organizations/invitations/[token]/page.tsx:246` (a component defined inside render, so its state resets on every render) |
| `immutability` | 1 | 1 | `use-retry.ts:91` (`executeWithRetry` used before it is declared, inside its own timer) |
| `void-use-memo` | 1 | 1 | `uppy-avatar-upload.tsx:61`: `useMemo` is used to call `uppy.on("upload-success", …)` and never unsubscribes. Each change of `handleComplete` adds another listener. **This is a real bug, not just style.** |
| Other v7 rules | 0 | | |

`packages/ui` (the `react-internal` config): 0 findings in 13 files. These counts match the earlier scratch run (16 / 29 / 2 / 1), plus `void-use-memo`, which that run's summary left out.

### `warn` doesn't work here

`apps/web` and `packages/ui` lint with `--max-warnings 0`, so a rule set to `warn` fails `pnpm lint` the same way `error` does. Each rule is either fixed or turned off.

### Effort per rule

| Rule | Typical fix | Estimate |
| --- | --- | --- |
| `refs` (13 left) | Assign refs in `useLayoutEffect`, or read through `useEffectEvent` (React 19.2, the pattern R2 introduces). `chat-panel.tsx` needs care: `.claude/rules/ai-chat.md` governs its streaming state. | 2–3 h |
| `static-components` (2) | Move the inner component to module scope and pass props | 30 min |
| `immutability` (1) | Declare with `function`, or use a ref to the retry function | 15 min |
| `void-use-memo` (1) | Change to `useEffect` that returns `uppy.off(...)`; add a test if `uppy-avatar-upload` has one | 30 min |
| `set-state-in-effect` (29) | No single fix. Hydration flags move to `useSyncExternalStore`, fetch-on-mount moves to an event or a data hook, and storage sync goes to a lazy initial state. 27 files, most of them pages without unit tests, so the fixes carry behaviour risk and need browser checks (which the owner deferred). | 1.5–2 days |

### React Compiler

`reactCompiler` has been a stable top-level option since Next 16.0. It needs `babel-plugin-react-compiler`, and Next applies it only to files with JSX or hooks. Builds get a little slower, and `compilationMode: 'annotation'` allows opting in per component. **Defer it.** The compiler skips or miscompiles exactly the code these rules flag, so it can't come before the lint is clean. No render-performance problem has been measured. Trigger: a measured render cost on a specific component, such as the Best for me list or `chat-panel`. Then try `annotation` mode on that component alone.

### Recommendation

One chore, sequenced after R2's task (which already fixes 3 `refs` findings):

- Bump `eslint-plugin-react-hooks` to `^7.1.1` in `packages/eslint-config/package.json`. Use `recommended-latest` in both `next.js` and `react-internal.js`, with `"react-hooks/set-state-in-effect": "off"` and a comment naming the trigger.
- Fix the 13 `refs`, 2 `static-components`, 1 `immutability` and 1 `void-use-memo` findings. That is about half a day.
- Verify: `pnpm lint`, `pnpm check-types`, `pnpm test`.
- Trigger for `set-state-in-effect`: a visible bug traced to a cascading effect render, or the owner un-deferring the signed-in browser checks (needed to test 27 page-level changes safely), or a React Compiler trial.

---

## 3. Evaluation prompt's 3,000-character description slice

### The code

- `packages/ai/src/tools/evaluate-job.ts:134`: `description: (job.description ?? "").slice(0, 3000)` in `jobTextFields`. That slice feeds both the prompt and `jobText`, which `verifyDealBreakerHits` checks quotes against.
- Best for me and search read the first **20,000** characters through `DESCRIPTION_CHARS` in `packages/utils/src/skill-terms.ts:16`.
- The plan's R6(e) already moves the deterministic "description mentions" line to the full description. The prompt slice stays at 3,000.

### What the slice costs in accuracy (found here, not in the plan)

`jobText` uses the same 3,000-character slice, and a deal-breaker hit must quote text from `jobText`. So a deal-breaker stated after character 3,000 ("travel up to 50%" in a benefits section near the end) can't be cited. The model can't see it, and verification would reject a quote anyway. That is a missed cap, not just a weaker score.

### Description lengths: no usable local data

| Local database (test container) | Jobs | Over 3,000 chars | Median length | Note |
| --- | --- | --- | --- | --- |
| `hust_e2e_test` | 120 | 120 | 4,340 (every row the same) | Synthetic seed, created 2026-12-07 |
| `e2e_check_test` | 120 | 0 | about 1,270 | Synthetic seed |
| `perf_test` | 48,000 | 48,000 | about 3,076 (p95 3,108) | Synthetic, generated for performance tests |

All three are synthetic, so none tells us what share of production descriptions run past 3,000. Production needs a read-only query (below).

### Token cost per +1,000 characters

At an estimated 3.5–4 characters per token for English, +1,000 characters is about 250–290 input tokens. Danish, Bengali and similar text costs more tokens per character. Prices come from `packages/ai/src/credits.ts:31-34`, where 1,000 credits = $1:

| Model | Input price | Per +1,000 chars per call | 3,000 → 6,000 | 3,000 → 20,000 | Base call (about 4k in, 1.5k out; `eval-set.md`) |
| --- | --- | --- | --- | --- | --- |
| Sonnet 5.5 | $2 / M | ≈ $0.0005–0.0006 (≈ 0.5 credit) | +≈ $0.0016 (+7%) | +≈ $0.009 (+39%) | ≈ $0.023 |
| Opus 5.5 | $4 / M | ≈ $0.0010–0.0012 (≈ 1.1 credits) | +≈ $0.0032 (+7%) | +≈ $0.018 (+39%) | ≈ $0.046 |

The output tokens barely change. These are the table's prices, not measured token counts. D3 records real input tokens per call, which calibrates the characters-per-token estimate.

### Should D3 measure it first?

Cost, no: the arithmetic above already settles it, and D3 adds only the characters-per-token figure. Benefit, D3 can't measure it as written. Its nine cases are short synthetic postings, and none puts the deciding fact past character 3,000. What decides the question is production length data plus one paired eval case.

### Recommendation: defer, with this trigger and spec

- Trigger: home-cluster runs the read-only query below with the next production check. **Raise the slice if 25% or more of recent jobs with a description run past 3,000 characters.**
- Spec when triggered: raise the slice to 6,000 in `jobTextFields`. That keeps `jobText` and the prompt on the same slice, so deal-breaker verification stays consistent. Make it a named constant. Add a D3 paired case: the same posting with "travel up to 50%" at character 2,500 and at character 4,500, expecting the hit in both after the change. Update `eval-set.md`'s cost line with the measured tokens.
- Not 20,000: prompt cost grows about 39% for text that is mostly boilerplate (benefits, EEO statements).

```sql
-- Read-only. Description length by site, jobs written in the last 30 days.
select site,
       count(*) filter (where coalesce(length(description), 0) >= 200)           as with_desc,
       count(*) filter (where length(description) > 3000)                         as over_3000,
       count(*) filter (where length(description) > 6000)                         as over_6000,
       count(*) filter (where length(description) > 20000)                        as over_20000,
       percentile_cont(0.5) within group (order by length(description))
         filter (where coalesce(length(description), 0) >= 200)                   as p50,
       percentile_cont(0.9) within group (order by length(description))
         filter (where coalesce(length(description), 0) >= 200)                   as p90
from jobs
where updated_at > now() - interval '30 days'
group by rollup (site)
order by with_desc desc nulls last
limit 30;
```

---

## 4. React vs "React Native" in search terms

### The gap (`skill-synonyms.md` §4 "Known gap")

`jobSearchTerms` (`packages/utils/src/skill-terms.ts:90-103`) stores every word and every adjacent word pair. A job that says only "React Native" stores both `react` and `react native`, so `textMentionsSkill(terms, "React")` and SQL's `terms @> {react}` match it. This affects Best for me's `text_hits` (`apps/web/lib/best-for-me.ts:172`), `jobMentionsTerms` in chat search (`packages/db/src/skill-sql.ts:41`), and the evaluation's "description mentions" line. The listed-skill path (`skill_keys`) is already correct, because `react native` ≠ `react`, and B1's `COMPOUND_SKILLS` fixes `jobSkillMatches`. G1 check 9 found `react-native` listed 26 times among the top 300 listed skills. How often it appears in prose is unknown.

### Size of the change

1. **Tokenizer** (`jobSearchTerms`, about 20 lines): within each field, leave out a word when every occurrence of it is the head of a `COMPOUND_SKILLS` phrase. Keep the pair, and keep the word if it also appears on its own anywhere in the same field or another field. "React / React Native" keeps `react`; "React Native" alone drops it. Read `COMPOUND_SKILLS` from B1's export, so the two lists stay one list. Unit tests in `skill-terms.test.ts`: compound only, compound plus standalone, compound split across a field boundary, `Snowflake Schema` vs `Snowflake`, and the pair still present.
2. **In-place rewrite.** `job_search_terms` rows are written only when a job is inserted or its content changes. `fill-search-terms` writes only missing rows (`"skip"`). The last-seen refresh doesn't rewrite terms. So existing rows keep the old tokenization indefinitely. Two options:
   - (a) **Recommended:** a `rewrite` mode for `runFillSearchTerms`, using an id cursor (`id > $cursor order by id limit 1000`) and `writeSearchTermsFor(..., "update")`, then `flushSearchTermsPendingFor` after each batch (this is required, per `.claude/rules/jobs-sync.md:44`: the pending list once took Best for me from 0.6 s to 37 s). The mode returns the cursor so the cron endpoint can be called again. About 40 lines plus an integration-test case. Race: a sync that changes a job between the rewrite's read and its upsert could be overwritten with terms from the older content. The tokenizer is deterministic and the window lasts milliseconds per batch, so run it between sync runs.
   - (b) `TRUNCATE job_search_terms` and run the existing fill. No code, but until the fill finishes every job falls back to its listed skills (`jobListsAnySkill`), so search and Best for me lose all prose matches for the duration. Not recommended.
3. **Production run:** about 50,200 jobs (G1 check 7), so about 50 batches of 1,000. Operator-run, with the owner's yes, between syncs.

Estimate: about one day, including tests and the `jobs-sync.md` rule update, plus the operator run.

### Recommendation: defer, with triggers

Reopen on whichever comes first:

- a user reports React Native jobs ranking for a React profile;
- the read-only count below shows that **5% or more** of the jobs whose terms contain `react` mention React only as "React Native";
- the next change that must rewrite every `job_search_terms` row anyway, such as a tokenizer change for entities or a change to `DESCRIPTION_CHARS`. Bundle this change into that rewrite so we pay for one rewrite, not two.

```sql
-- Read-only. Jobs that mention "react native" but never "react" on its own (approximation in SQL regex).
select count(*) filter (where t.terms @> array['react'])                                   as react_terms,
       count(*) filter (where t.terms @> array['react native']
                          and coalesce(j.title, '') || ' ' || coalesce(j.description, '') || ' ' || coalesce(j.skills::text, '')
                              !~* '\mreact\M(?!\s*[-_]?\s*native)')                       as react_native_only
from job_search_terms t join jobs j on j.id = t.id
where t.terms @> array['react'];
```
