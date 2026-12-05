# Follow-ups after v0.2.4: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clear the reachable dependency advisories, meter a chat turn the user stops, retire the
deprecated next-intl parameter, and remove the "Hust" trademark from what the live site shows,
without changing any stored identifier.

**Architecture:** Five independent commits on `develop`, each with its own unit and live checks,
then one release. Larger moves (AI SDK v7, the package-scope rename, tool-call metering, the
Trigger.dev concurrency API) are deferred with a named trigger each.

**Tech Stack:** pnpm 10, Next.js 16.4, Vercel AI SDK 6.0.343, zod 3 → 4, next-intl 4.16,
`@opentelemetry/sdk-node`, Jest 30.2.

**Spec:** none. The evidence and every decision's reasoning are in
`docs/superpowers/research/2026-12-05-followups.md`. Read its Summary table before starting a task.

Status: draft, 2026-12-05. Reviewed on 2026-12-05 by an independent reader who ran the Task 1, 2,
3 and 5 tests in scratch projects; its eight findings were checked against the code and applied.
Approved 2026-12-05 and run Native. Tasks 1 to 5 landed on `develop` (`8bb8164`, `531908e`, `173f2e4`,
`15f7fd6`, `447b0df`), plus `125b6e4`, which restricts request URL fields to http(s). Task 6 (the
release) landed: `v0.2.5` on `de404bc`, live from 2026-12-05 15:25 EST, since superseded by `v0.3.0`.
Status: finished 2026-12-05.

## Owner decisions

Settled (do not raise again): stay on Jest 30.2; young packages are fine when they carry an
advisory fix; no `pnpm dedupe`; AI SDK v7 is its own task; the Gauzy seams stay optional.

Answered by the owner on 2026-12-05: the plan is approved and runs Native. R0 yes, on screen
only. R1 `assay.matherly.net`. R2 the API docs page links to the GitHub repository's issues, and
the default `EMAIL_FROM` sender is `assay@example.com` (a placeholder each deployment overrides).

Asked:
- **R0.** Reverse part of the deviations row at `docs/upstream-review/deviations.md:53`, which
  says the code keeps "Hust" and the `hust.so` defaults until the full rename and "nothing is
  renamed piecemeal". Task 4 renames what users see now and keeps every identifier. Blocks Task 4.
- **R1.** The production domain the `hust.so` fallbacks become. The live site is
  `assay.matherly.net`. Blocks Task 4.
- **R2.** The support address that replaces `support@ever.co` in
  `apps/web/app/(dashboard)/settings/api-docs/page.tsx`, and the default sender that replaces
  `alerts@hust.so` (`EMAIL_FROM` in `apps/web/lib/env.ts:94` and `packages/email/src/index.ts:29`).
  A sender address on the R1 domain is not usable until someone owns that mailbox. Blocks Task 4.
- **R3.** Tool-call metering: price tool model calls (evaluateJob, draft tools, CV parse,
  batchEvaluate) or keep them free. Needed before payments go on, not for this plan. Decide with it
  whether to bill a turn stopped before its first step finishes: after Task 2 it is free, because
  `onFinish` does not fire with no finished step (`ai` 6.0.343) and the in-flight step has no usage.
- **R4.** Package scope (`@assay/*` or keep `@ever-hust/*`) and model-key prefix. Not for this plan.

## Global constraints

- Run pnpm as `mise exec node@26.13.1 -- pnpm ...`. Jest flags go straight after `pnpm test`.
- Write the failing test first, see it fail for the stated reason, then make it pass.
- After any edit to a test file run `pnpm check-types` and `pnpm lint`. Jest does not type-check.
- Match the style around each edit. Do not run `pnpm format` over a file.
- Open the matching `.claude/rules/` file before changing code in its area (`ai-chat.md` for Task 2,
  `api-routes.md` for Task 5, `web-ui.md` and `env-startup.md` for Task 4, `unit-tests.md` for all).
- Before any live check or `pnpm test:e2e`, rebuild the image the check runs against:
  `docker compose up -d --build assay-web` from `~/dev/washplant`. Playwright reuses whatever
  answers on port 8443 (`reuseExistingServer`), so a stale image passes silently.
  `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED` is a build argument (`../docker-compose.yml:29`), so turning
  payments on for Task 2's live check needs the rebuild too.
- Do not change any stored or wire identifier: model keys `hust:*`, Stripe lookup keys and metadata,
  localStorage names, env var names, `hust.local`, the Redis prefix, DB and K8s names.
- Keep the Ever Co. LTD copyright and the trademark paragraph in `NOTICE`.
- "Ever Jobs" names the external API and is never renamed.
- Every standing difference from upstream gets a row in `docs/upstream-review/deviations.md` in the
  commit that makes it.
- Before each commit: `/simplify`, then `/code-review` on that commit's diff. Task 1 and Task 5 also
  get the `security-reviewer` subagent.
- One commit per task, only when the owner says so. Each push and each tag needs its own yes.
  `gh` calls pass `--repo jrmatherly/Assay`.

## Review focus

1. **A PATCH that omits a field must not reset it.** zod 4 applies a `.default()` wrapped in
   `.optional()` or `.partial()`. Pinned in Task 5 step 1.
2. **A stopped turn is billed once, never twice.** `onFinish` fires after an abort in 6.0.343, so
   metering in `onAbort` too would double-bill. Pinned in Task 2 step 1 by `toHaveBeenCalledTimes(1)`.
3. **Langfuse traces keep exporting after the OpenTelemetry bump.** A silent drop shows no error.
   Pinned by Task 1's live check.
4. **A bad or missing `NEXT_LOCALE` cookie falls back to English.** Pinned in Task 3 step 1.
5. **The brand change does not touch a stored identifier.** A user's saved model and hidden jobs
   survive. Pinned in Task 4 step 1 by the allowlist.
6. **zod 4 `.uuid()` is RFC-strict.** A non-RFC id such as `00000000-0000-0000-0000-000000000001`
   is rejected (`apps/web/app/api/chat/sessions/[id]/messages/route.ts:21`). The client sends
   `randomUUID()`, so real traffic passes; seed data and e2e fixtures may not. Checked in Task 5
   step 6.

## Landing order

| Task | Depends on | Files it may touch |
| --- | --- | --- |
| 1 Audit: OpenTelemetry, faker, overrides | none | `package.json`, `apps/web/package.json`, `pnpm-lock.yaml`, `docs/upstream-review/deviations.md` |
| 2 Meter a stopped chat turn | none | `packages/ai/src/agents/orchestrator.ts`, `orchestrator-metering.test.ts`, `apps/web/app/api/ai/chat/route.ts`, `apps/web/lib/__tests__/chat-route.test.ts`, `.claude/rules/ai-chat.md` |
| 3 next-intl explicit locale | none | `apps/web/i18n/request.ts`, `apps/web/lib/__tests__/i18n-request.test.ts` |
| 4 Brand literals | R0, R1, R2 | the files in Task 4, a new guard test, `deviations.md:53` |
| 5 zod 4 | Task 1 (lockfile) | 5 `package.json`, lockfile, the 4 type-error sites, `apps/web/lib/api-schemas.ts`, tests |
| 6 Release `v0.2.5` | the tasks that landed | tag only |

Tasks 1, 2 and 3 are independent and can land in any order. Task 5 rebases on Task 1's lockfile.

---

### Task 1: Clear the OpenTelemetry, faker and build-tool advisories

**Files:**
- Modify: `apps/web/package.json` (`@opentelemetry/sdk-node` `^0.212.0` → `^0.223.2`; delete the
  `@faker-js/faker` devDependency)
- Modify: `package.json` (add a `pnpm.overrides` block)
- Modify: `pnpm-lock.yaml`, `docs/upstream-review/deviations.md`

**Interfaces:** none.

- [ ] **Step 1: Record the baseline.** Run `pnpm audit --json | jq .metadata.vulnerabilities`.
  Expected: critical 1, high 11, moderate 21.
- [ ] **Step 2: Bump and remove.** Edit `apps/web/package.json` as above. In the root `package.json`
  add:

  ```json
  "pnpm": {
    "overrides": {
      "engine.io-client>ws": "^8.23.0",
      "@tailwindcss/typography>postcss-selector-parser": "^6.1.5",
      "baseline-browser-mapping": "^2.11.0"
    }
  }
  ```
- [ ] **Step 3: Install.** `pnpm install`. Expected: `pnpm why @opentelemetry/api` shows only 1.9.x,
  and `pnpm why jest` shows 30.2.0. If either moved, stop and report.
- [ ] **Step 4: Verify.** `pnpm check-types`, `pnpm lint`, `pnpm test`, `pnpm build`. All pass.
  `pnpm audit --json | jq .metadata.vulnerabilities` gives critical 0, high 1 (zod), moderate 10.
- [ ] **Step 5: Docker.** With the Langfuse keys set in the stack's env file (ask the owner; agents
  cannot read `.env`), run `docker compose up -d --build assay-web` from `~/dev/washplant`.
  Expected: the web container logs `[langfuse] OpenTelemetry tracing initialized`. Without the keys
  it logs `Tracing disabled` (`apps/web/instrumentation.ts:52-55`), which proves nothing.
- [ ] **Step 6: Live check (Review focus 3).** In the same stack, send one chat turn. Expected: a trace with the orchestrator span appears in Langfuse.
- [ ] **Step 7: Deviations row.** Add a row: the overrides and why each parent cannot take the fix
  (engine.io-client pins `ws ~8.21.0`; typography 0.5.20 pins postcss-selector-parser 6.0.10), and
  that `sdk-node` stays below 0.300 until Sentry 11 (Sentry 10 caps `@opentelemetry/api` below 1.10).
- [ ] **Step 8: Commit.**

  ```bash
  git add package.json apps/web/package.json pnpm-lock.yaml docs/upstream-review/deviations.md
  git commit -m "fix(deps): clear the OpenTelemetry, ws and build-tool advisories"
  ```

### Task 2: Meter a chat turn the user stops

**Files:**
- Modify: `packages/ai/src/agents/orchestrator.ts` (`OrchestratorOptions`, the `streamText` call)
- Modify: `apps/web/app/api/ai/chat/route.ts:248-257`
- Test: `packages/ai/src/agents/orchestrator-metering.test.ts`, `apps/web/lib/__tests__/chat-route.test.ts`
- Modify: `.claude/rules/ai-chat.md`

**Interfaces:**
- Produces: `OrchestratorOptions.abortSignal?: AbortSignal`, passed straight to `streamText`.

- [ ] **Step 1: Write the failing test** in `orchestrator-metering.test.ts`, inside
  `describe("chat credit metering")`:
  `it("charges the finished steps once when the client disconnects mid-turn")`.
  Step 1's mock model reports usage 1000 in / 500 out and calls `updateFilters`. Step 2's mock emits
  one text delta, then rejects with an `AbortError` when its `abortSignal` fires. The test creates an
  `AbortController`, passes `abortSignal: ac.signal`, reads `toUIMessageStreamResponse().body` until
  the delta arrives, cancels the reader, calls `ac.abort()`, and waits 50 ms. Assert:

  ```ts
  expect(recordChatUsage).toHaveBeenCalledTimes(1);
  expect(recordChatUsage).toHaveBeenCalledWith({ userId, modelKey, inputTokens: 1000, outputTokens: 500 });
  ```
- [ ] **Step 2: Run it.** `pnpm test --selectProjects ai --testPathPatterns orchestrator-metering`.
  Expected: FAIL, `recordChatUsage` called 0 times.
- [ ] **Step 3: Implement.** Add `abortSignal?: AbortSignal` to `OrchestratorOptions` with a one-line
  comment (a client disconnect or Stop aborts the provider call), destructure it, and pass it to
  `streamText`. Leave `onFinish` as the only metering callback. Add no `onAbort` metering.
- [ ] **Step 4: Run it.** Same command. Expected: PASS, and the four existing metering tests pass.
- [ ] **Step 5: Route test.** In `chat-route.test.ts` add
  `it("passes the request's abort signal to the orchestrator")`: assert
  `mockCreateOrchestratorStream.mock.calls[0][0].abortSignal` is the request's `signal`. Run it, see
  it fail, add `abortSignal: req.signal,` to the call at `route.ts:248`, see it pass.
- [ ] **Step 6: Rule.** Add one sentence to `.claude/rules/ai-chat.md`: the route passes `req.signal`
  so Stop aborts the provider call; metering stays in `onFinish` (which fires after an abort) and
  must never also run in `onAbort`. Test: the new metering test.
- [ ] **Step 7: Live check.** Rebuild with `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED=true` (owner sets it
  in the env file). With a platform model, start a long
  answer and press Stop. Expected: one `usage` row in `credit_transactions` for that turn, and the
  provider request ends (no further tokens in the Langfuse trace).
- [ ] **Step 8: Commit.**

  ```bash
  git add packages/ai/src/agents/orchestrator.ts packages/ai/src/agents/orchestrator-metering.test.ts apps/web/app/api/ai/chat/route.ts apps/web/lib/__tests__/chat-route.test.ts .claude/rules/ai-chat.md
  git commit -m "fix(ai): meter a chat turn the user stops, and stop the provider call"
  ```

### Task 3: Use next-intl's explicit locale instead of `requestLocale` (optional)

Cleanup only: no caller passes an explicit `locale` and next-intl has no removal date. It earns its
place by adding the first test of locale selection; drop it if the owner prefers.

**Files:**
- Modify: `apps/web/i18n/request.ts`
- Create: `apps/web/lib/__tests__/i18n-request.test.ts` (inside the `web-lib` Jest project's match)

**Interfaces:** none.

- [ ] **Step 1: Write the failing tests.** Mock `next-intl/server` with
  `getRequestConfig: (f) => f`, `next/headers` with a `cookies` mock, and `next-intl` itself with a
  `hasLocale: (list, v) => list.includes(v)` stand-in. `next-intl` is ESM-only, and without that
  mock the suite fails to load with `Must use import to load ES Module`. Import the default export of
  `../../i18n/request`. Four tests:
  - `it("uses a valid NEXT_LOCALE cookie")`: cookie `es` → `locale` `"es"`, `messages` equal
    `apps/web/messages/es.json`.
  - `it("falls back to English for an unknown cookie")`: cookie `xx` → `"en"`.
  - `it("falls back to English when cookies() throws")`: → `"en"`.
  - `it("prefers an explicit locale over the cookie")`: call with `{ locale: "es" }`, cookie `en` →
    `"es"`.
- [ ] **Step 2: Run them.** `pnpm test --testPathPatterns i18n-request`. Expected: the first three
  pass, the fourth fails (the explicit locale is ignored).
- [ ] **Step 3: Implement.** Change the callback to `async ({ locale: explicit })`, start
  `requested` from `explicit`, keep the cookie fallback as it is, and delete the stale comment about
  next-intl middleware.
- [ ] **Step 4: Run them.** Expected: all four pass. `pnpm check-types` passes with no deprecation
  use of `requestLocale` left (`git grep requestLocale apps/web` is empty).
- [ ] **Step 5: Live check.** Rebuild, then switch the language to Spanish and reload a
  dashboard page. Expected: Spanish text. Clear the cookie: English.
- [ ] **Step 6: Commit.**

  ```bash
  git add apps/web/i18n/request.ts apps/web/lib/__tests__/i18n-request.test.ts
  git commit -m "fix(web): read next-intl's explicit locale instead of the deprecated requestLocale"
  ```

### Task 4: Remove the "Hust" brand from what the site shows (waits on R0, R1, R2)

**Files:**
- Modify: every line the Step 1 guard reports that a user can see. At least: page `metadata`
  titles (for example `apps/web/app/(dashboard)/inbox/page.tsx:5`), `apps/web/app/api/docs/route.ts`,
  `apps/web/app/api/og`, `openapi-spec.ts`, `apps/web/lib/auth-errors.ts`, `apps/web/lib/payments.ts`,
  `apps/web/components/settings/credits-card.tsx`, `apps/web/components/inbox/inbox-connect.tsx`,
  `packages/plugin/src/index.ts` (`PROVIDER_LABELS` text only), `packages/plugins/notify-resend/src/index.ts`,
  `packages/stripe/src/credits-checkout.ts` (product name only, not lookup keys or metadata), the
  `evaluate-job.ts` and `draft-outreach.ts` prompts, `apps/web/app/(dashboard)/settings/api-docs/page.tsx`.
- Modify: the defaults, which exist twice: `packages/utils/src/constants.ts:1` (`APP_NAME`),
  `apps/web/lib/env.ts:94,97,98` (`EMAIL_FROM`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_APP_NAME`) and
  `packages/email/src/index.ts:29,33` (`EMAIL_FROM`, `getAppUrl`).
- Modify: `apps/web/public/manifest.json`. It is static and cannot read `APP_NAME`, so write the
  literal "Assay".
- Modify the tests that assert the old defaults: `apps/web/lib/__tests__/env.test.ts:125,139,146`,
  `packages/ai/src/prompts.test.ts:31`.
- Modify: `docs/upstream-review/deviations.md:53`.
- Create: `apps/web/lib/__tests__/brand-literals.test.ts`, `apps/web/lib/__tests__/brand-allowlist.txt`.

**Interfaces:**
- Consumes: `APP_NAME` in `packages/utils/src/constants.ts:1`.

- [ ] **Step 1: Write the guard test.** `it("ships no Hust brand outside the allowlist")` runs
  `git grep -nIwE 'Hust|hust\.so|support@ever\.co' -- apps packages ':!*.test.*' ':!apps/docs'`
  (a word match: a narrower pattern missed about 20 visible lines in review) and fails on any line
  not in `brand-allowlist.txt` beside the test. The allowlist holds comments, the stored identifiers
  this plan keeps (Global constraints), and legal lines, one `path:pattern` per line, each with a
  reason.
- [ ] **Step 2: Run it.** Expected: FAIL, listing about 110 lines (112 measured on 2026-12-05).
- [ ] **Step 3: Replace.** Route each user-visible literal through `APP_NAME`; set the `APP_NAME`
  and `NEXT_PUBLIC_APP_NAME` defaults to `"Assay"`, the URL defaults to the R1 domain, and the
  sender and support addresses to R2. Keys of `PROVIDER_LABELS` stay `hust`; only the label text
  changes. Update the four test assertions to the new defaults.
- [ ] **Step 4: Run it.** Expected: PASS. Then `pnpm check-types`, `pnpm lint`, `pnpm test`,
  `pnpm build` all pass. The model-key tests in `packages/plugin` pass unchanged (Review focus 5).
- [ ] **Step 5: Live check.** Rebuild, then check the browser tab title, the install name from the
  manifest, the OG image at `/api/og`, the API reference at `/api/docs`, and the model picker labels:
  all show Assay. A user whose saved model is a `hust:*` key still gets that model.
- [ ] **Step 6: Outside the repo.** The live orchestrator system prompt comes from Langfuse prompt
  management, which the guard cannot see. Ask the owner to check the production prompt for "Hust".
- [ ] **Step 7: Deviations.** Rewrite the row at `deviations.md:53` as decided in R0: user-visible
  branding says Assay and goes through `APP_NAME`; identifiers, `@ever-hust/*` and code names keep
  "hust" until the full rename. Name the guard test as the check every later upstream port must pass.
- [ ] **Step 8: Commit.** `fix(web): show the Assay name instead of the Hust trademark`.

### Task 5: Move to zod 4

**Files:**
- Modify: `zod` to `^4.6.7` in `apps/web/package.json`, `packages/ai/package.json`,
  `packages/cv-parser/package.json`, `packages/jobs-api/package.json`, `packages/utils/package.json`;
  `pnpm-lock.yaml`
- Modify: `packages/ai/src/structured/contract.ts:38`, `apps/web/lib/cron-route.ts`,
  `apps/web/app/api/cron/job-alerts/route.ts`, `apps/web/app/api/cron/batch-evaluate/route.ts`,
  `apps/web/lib/api-schemas.ts:209`
- Test: `apps/web/lib/__tests__/user-settings-route.test.ts`

**Interfaces:** none new. `contract.ts` replaces zod 3's `SafeParseReturnType` with zod 4's
`ZodSafeParseResult`; `cron-route.ts` drops `ZodTypeDef` from its generic.

- [ ] **Step 1: Write the guard test** in `user-settings-route.test.ts`:
  `it("keeps the saved salary currency when a PATCH leaves it out")`. Saved preferences have
  `salaryCurrency: "EUR"`; PATCH sends `{ preferences: { salaryMin: 50000 } }`. Assert the written
  preferences have `salaryCurrency: "EUR"`. It passes on zod 3.
- [ ] **Step 2: Bump.** Change the five ranges, `pnpm install`. Run `pnpm check-types`. Expected: 10
  errors in the four files listed.
- [ ] **Step 3: Run the guard.** `pnpm test --testPathPatterns user-settings-route`. Expected: the new
  test FAILS with `salaryCurrency` `"USD"`, and two existing tests in the file fail for the same
  reason (measured in research).
- [ ] **Step 4: Fix defaults.** Change `api-schemas.ts:209` to `z.string().max(10).optional()`.
  Nothing reads `preferences.salaryCurrency` (the other `salaryCurrency` reads are job fields), so no
  default needs moving. Then check the 17 other `.default(` sites (13 more in `api-schemas.ts`, and
  `search-jobs.ts:55,63`, `evaluate-job.ts:43`, `draft-cover-letter.ts:37` in `packages/ai/src/tools`)
  and every `.partial(` of a schema that has one. A default inside an optional or partial field that
  a PATCH can omit is a bug of the same kind; a default on a query parameter or tool input is fine.
- [ ] **Step 5: Fix the type errors** in the four files.
- [ ] **Step 6: Verify.** `pnpm check-types`, `pnpm lint`, `pnpm test`, `pnpm build`; rebuild the
  stack, then `pnpm test:e2e`. Grep seed data and e2e fixtures for non-RFC UUIDs (Review focus 6). Tests that assert zod error text may need the new message; change the
  expected text only where the behaviour is the same. `pnpm audit` gives 0 high.
- [ ] **Step 7: Live check.** In the rebuilt stack: save settings with a currency, change only the
  minimum salary, reload, and see the currency kept. Run one chat turn with a tool call and one CV
  upload (the AI SDK and the CV parser read zod schemas).
- [ ] **Step 8: Commit.** `fix(deps): move to zod 4 to clear GHSA-mrhx-c7xc-m3w5`.

### Task 6: Release `v0.2.5`

- [ ] **Step 1:** With the owner's yes, push `develop`. Wait for a green CI push run on the head.
- [ ] **Step 2:** With a separate yes, `git tag -a v0.2.5 <sha> -m "v0.2.5: <one line>"` and push the
  tag. Confirm the release run and both image digests.
- [ ] **Step 3:** Send the digests and the rollback digests (`v0.2.4`: web `sha256:53e0e509…`,
  migrate `sha256:f80cc8e8…`) to the home-cluster session. Rollout is the owner's go there.
- [ ] **Step 4:** After rollout: health reports the new commit; the deferred browser checks from the
  v0.2.4 handoff run now, plus each task's live check on the live site.

---

## Deferred, each with the trigger that brings it back

| Item | Trigger | Ready material |
| --- | --- | --- |
| Trigger.dev named `concurrencyLimit` on all five sync tasks | an SDK release that removes or warns on `queue({ concurrencyLimit })`, or job sync is switched on | code and test in research doc section 4 |
| Tool-call metering, `evaluateJob` abort forwarding | before payments go on (R3) | research doc section 2 |
| Runtime identifier renames (Stripe keys, model-key prefix, localStorage, env var) | before payments go on; Stripe keys first | research doc section 6 |
| AI SDK v7 | no `ai-v6` release for 60 days; a 7.x-only advisory; a needed 7.x-only feature; Langfuse drops the v6 path | research doc section 5 |
| Package scope rename | the fork stops porting upstream | research doc section 6 |
| glob, minimatch, esbuild advisories | Jest or drizzle-kit releases that take the fix | research doc section 1 |
| `@opentelemetry/sdk-node` 0.300+ | Sentry 11 upgrade | research doc section 1 |

## Not proven by this plan

The live Trigger.dev server version, Stop end to end on the live site, the Langfuse span on an
aborted turn, and the trademark reading (not legal advice).
