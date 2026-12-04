# Public deployment: implementation plan

Spec: `docs/superpowers/specs/2026-12-04-public-deployment.md`. Read its goal and its decision list
(D1 to D18) in full before starting a task. A task step that contradicts a decision is wrong.
Evidence for the claims below: `docs/superpowers/research/2026-12-04-public-deployment.md`.

Target: `v0.2.0`. Status: reviewed on 2026-12-04 by two independent readers against the code and
the installed better-auth 1.7.28, and corrected. The owner approved it on 2026-12-04, with one
local commit per task. Tasks 1 to 7b are built and committed locally on `develop`, not pushed.
Task 8 is the docs pass. Tasks 9 and 10 are outstanding.

## Rules for every task

- Run `pnpm` as `mise exec node@26.13.1 -- pnpm ...`. Jest flags go straight after `pnpm test`.
- Write the failing test first, see it fail for the right reason, then make it pass.
- After any edit to a test file run `pnpm check-types` and `pnpm lint`. Jest does not type-check.
- Match the style around each edit. Do not run `pnpm format` over a file.
- Open the matching file under `.claude/rules/` before changing code in its area.
- Do not edit `packages/email/src/send.ts`, `send.test.ts` or `work/follow-up-nudges.ts`.
  `work/job-alerts.ts` gets exactly the edit in Task 4 step 6 (D8) and nothing else. Its comment
  about a 6-hour full sync stays as it is.
- Each new setting defaults to today's behaviour. A task is not done until the existing suite
  passes with the setting unset.
- Every new setting goes into `turbo.json` `globalEnv` in the task that adds it. The web app
  lints with `--max-warnings 0` and `turbo/no-undeclared-env-vars` flags an unlisted
  `process.env` read.
- Every task that adds a setting or changes behaviour adds its row to
  `docs/upstream-review/deviations.md`, its lines to `apps/web/.env.example` and its sentence to
  the matching `.claude/rules/` file, before that task's commit.
- Before each task's commit: `/simplify`, then `/code-review` on that task's diff. Tasks 3, 5 and
  6 also get the `security-reviewer` subagent.
- One commit per task, made only when the owner says so. Nothing is pushed or tagged without a
  separate yes for each.

## Task 1: Claude Haiku 5.5 (spec section 5, D11)

Files: `packages/plugin/src/index.ts`, `packages/ai/src/model-router.ts`,
`packages/ai/src/credits.ts`, `packages/cv-parser/src/index.ts`, `.github/workflows/ci.yml`,
`packages/ai/src/model-router.test.ts`, `docs/ARCHITECTURE-DECISIONS.md`,
`docs/MVP-IMPLEMENTATION-SUMMARY.md`.

1. Tests first, in `model-router.test.ts`:
   - `aiModel` set to the old platform key `hust:anthropic/claude-haiku-4.5` is served
     `claude-haiku-5-5`, and so is the new key `hust:anthropic/claude-haiku-5.5`.
   - A user with a saved Anthropic key and `aiModel` set to the old own-key entry
     `anthropic:claude-haiku-4-5-20251001` is served `claude-haiku-5-5` on that key. Without this
     case an alias to the wrong string passes every other test.
   - An unknown non-Anthropic route with no OpenRouter key falls back to `claude-haiku-5-5`.
   - `costInCredits` for the Haiku 5.5 key prices at 0.1 in and 0.5 out.
2. Catalog: the two Haiku entries become `anthropic/claude-haiku-5.5` ("Hust · Claude Haiku 5.5",
   a slug OpenRouter lists, checked 2026-12-04) and `claude-haiku-5-5` ("Claude Haiku 5.5").
   `LEGACY_MODEL_KEYS` gains `hust:anthropic/claude-haiku-4.5` and
   `anthropic:claude-haiku-4-5-20251001`, pointing at the new keys.
3. Router: `ANTHROPIC_ROUTE_FALLBACK` maps `anthropic/claude-haiku-5.5` to `claude-haiku-5-5`. The
   last-resort fallback and its warning text name Haiku 5.5.
4. Credits: replace the two `claude-haiku-4` rows with `claude-haiku-5.5` and `claude-haiku-5-5` at
   `{ in: 0.1, out: 0.5 }`. The price rises fivefold above a 100K-token prompt and the table holds
   one price per model. Say so in a comment.
5. CV parser: `anthropic("claude-haiku-5-5")`.
6. `ci.yml`: delete the `DEFAULT_AI_MODEL` line. Only `apps/web/lib/env.ts` reads it, and nothing
   imports that file but its own test.
7. Docs: the two fork-owned docs that say "Haiku 4.5" follow. `docs/PRD.md` is upstream's document
   and stays.

Check: `pnpm test --selectProjects ai`, `pnpm test --selectProjects cv-parser`,
`git grep -n -i 'haiku[ -]*4' -- . ':!pnpm-lock.yaml' ':!docs/PRD.md'` prints only the two alias
keys and their tests, `actionlint -ignore 'label "ubuntu-26.04" is unknown' .github/workflows/ci.yml`.

Not checkable here: that `generateObject` in the CV parser and a chat with an organization
`temperature` work on Haiku 5.5. Both are rollout checks. An organization `temperature` is an
existing risk on every current Claude model, not one this task adds.

## Task 2: Full sync narrowed to site categories (spec section 4)

Files: `packages/triggers/src/ingest/config.ts`, `config.test.ts`,
`apps/web/lib/jobs-sync-route.ts`, `jobs-sync-route.test.ts`,
`apps/web/app/api/jobs/sync/route.ts` (comment), `turbo.json`, `docs/internal/CRON_ENDPOINTS.md`,
`docs/internal/SELF_HOSTING.md`.

1. Tests first, in `config.test.ts`: `readSyncEnv` parses `JOBS_SYNC_FULL_SITE_CATEGORIES` (empty
   gives `[]`, unknown values are dropped with a warning); `buildSyncPlan` in full mode sends
   `siteCategories` when the list is not empty, sends no field when it is empty, and prefers a
   request value over the setting. In `jobs-sync-route.test.ts`: the case at line 206 flips, so
   full mode with `siteCategories` is accepted and the upstream input carries it; line 207, full
   mode with `searchTerms`, still answers 400.
2. `SyncEnvConfig` gains `fullSiteCategories`, read with `parseSiteCategories(value, [])`.
3. `buildSyncPlan`'s full branch spreads `siteCategories` only when non-empty. Fix the comment at
   `config.ts:222-223`.
4. The route's `superRefine` refuses only `searchTerms` in full mode. Update the schema comment at
   `jobs-sync-route.ts:70`, the route's doc comment and `api/jobs/sync/route.ts:14-15`.
5. Add the variable to `turbo.json` `globalEnv` (`sync-env.test.ts` fails without it).
6. Docs. The repo's defaults stay at every 6 hours: the tables, the Trigger.dev schedule
   (`sync-runner.ts:96`) and `.deploy/k8s/sync-full-cronjob.yaml` with its test are not changed.
   Add:
   - the setting, and that it also narrows the Trigger.dev full task, which calls the same planner;
   - that a narrowed run leaves other sources unrefreshed: they show as stale after 10 days, a
     run that is also cut short can raise the stale-source alarm, and their postings reach the
     90-day cleanup;
   - that a deployment may run the full sync less often in its own scheduler, and that alerts
     announce a posting only when it was found within 3 days of being posted, so the interval plus
     one missed run should stay under that. The owner's deployment uses 24 hours (D13).

Check: `pnpm test --testPathPatterns 'ingest/config|jobs-sync-route|sync-env|jobs-sync-cronjob'`.

## Task 3: Client address (spec section 1)

Files: new `apps/web/lib/client-ip.ts` and `apps/web/lib/__tests__/client-ip.test.ts`; the six
routes (`api/health`, `api/auth/[...all]`, `api/branding/resolve`, `api/jobs/map`, `api/jobs/[id]`,
`api/jobs/search`); `packages/auth/src/index.ts`; a new shared test helper
`packages/auth/src/load-auth.testutil.ts` and `packages/auth/src/auth-options.test.ts`;
`apps/web/lib/startup-checks.ts` and its test; `turbo.json`.

1. Tests first, in `client-ip.test.ts`:
   - With `CLIENT_IP_HEADER=cf-connecting-ip`, two requests with the same `cf-connecting-ip` and
     different `X-Forwarded-For` values return the same key.
   - Through the real `applyRateLimit` with the `public` tier, the 21st such request is refused
     while `X-Forwarded-For` changes on every request.
   - Setting present, header absent: the rightmost `X-Forwarded-For` entry is returned. With no
     `X-Forwarded-For` either, `unknown`.
   - Setting unset: the first `X-Forwarded-For` entry, as today.
2. Write `clientIp(req: Request): string`. Read the setting on each call, so the test can change
   it. No route here runs on the edge runtime.
   Why the rightmost entry: Next.js fills `X-Forwarded-For` with the socket address when the header
   is missing (`next/dist/server/base-server.js:604`), and a proxy appends its peer on the right.
   So an in-cluster caller or a client that reaches the gateway without the trusted header gets
   its own bucket, and a client cannot choose that entry while a proxy sits in front.
3. Replace the six inline header reads with `clientIp(req)`. Keys and tiers stay as they are.
4. Build the shared helper `loadAuth(env)`: it sets the environment, then loads
   `packages/auth/src/index.ts` inside `jest.isolateModules`, with the same `jest.mock` lines
   `better-auth-contract.test.ts` uses (the real better-auth is loaded through Node's own loader,
   because Jest cannot load the ESM-only package). `index.ts` reads the environment at import, so
   every case needs its own load. Tasks 5 and 6 reuse this helper.
5. Auth test: with the setting present, `getIP` (exported from `better-auth/api`) called with the
   loaded `auth.options` and a request carrying a forged multi-entry `X-Forwarded-For` and a
   `cf-connecting-ip` returns the `cf-connecting-ip` value. With the setting unset the result is
   `127.0.0.1`, which is `getIP`'s fallback under `NODE_ENV=test`, not null.
   Then add `advanced.ipAddress.ipAddressHeaders` to `index.ts` when the setting is present. This
   also fixes the address better-auth stores on a session.
6. Startup: in production with the setting absent, warn that rate limits trust a header any client
   can set. Test it beside the existing startup tests.
7. Docs: `RATE_LIMITING.md` gets a section on how the address is chosen. `SELF_HOSTING.md` names
   the setting and what the deployment must hold: the header is set and overwritten by a proxy the
   operator controls, nothing after that proxy removes it, and any path that reaches the app
   without that proxy must strip a client-supplied copy. `api-routes.md` says public limits key
   on `clientIp(req)` and a route never parses `X-Forwarded-For` itself.

Known limit, recorded in the spec: when the trusted header is absent, better-auth's own limiter
still falls back to one shared bucket per path. That only affects callers that bypass the proxy.

Check: `pnpm test --testPathPatterns 'client-ip|rate-limit|route-id-body-parsing|route-page-parsing|startup|packages/auth'`,
`pnpm lint`, and `git grep -n 'x-forwarded-for' apps/web/app` prints nothing.

## Task 4: Paid access for every signed-in user when payments are off (spec section 3, D4, D8, D15)

One rule replaces the scattered checks: a user has paid access when their subscription is `active`
or `past_due`, or when payments are off and the user is not a guest.

Files: `packages/ai/src/payments.ts`, `payments.test.ts`, `packages/ai/package.json`;
`apps/web/lib/subscription-gate.ts` and its test; `apps/web/app/api/ai/chat/route.ts` and
`chat-route.test.ts`; `apps/web/app/api/user/alerts/route.ts` and `user-alerts-route.test.ts`;
`apps/web/app/api/user/credits/route.ts`; `packages/ai/src/tools/create-alert.ts`, `apply-job.ts`,
`interview-prep.ts`, `submit-answers.ts` and their tests; `packages/triggers/src/work/job-alerts.ts`
and `job-alerts.test.ts`; `apps/web/hooks/use-subscription.ts`, `apps/web/app/(dashboard)/settings/page.tsx`,
`profile/page.tsx`, `components/settings/alerts-card.tsx`, `subscription-card.tsx`,
`ai-model-card.tsx`, `credits-card.tsx`; `tests/e2e/authed/alerts.authed.spec.ts`.

1. Tests first, in `payments.test.ts`: `hasPaidAccess({ subscriptionStatus, isAnonymous })` is
   true for `active` and `past_due` whatever the flag; with the flag off it is true for any other
   status unless `isAnonymous` is true; with the flag on it is false for a free user.
2. Add `hasPaidAccess` to `packages/ai/src/payments.ts` and export `./payments` from
   `packages/ai/package.json`. Server code uses this function, which reads the flag on each call.
   `apps/web/lib/payments.ts` fixes its flag at import, so a test could not flip it.
3. `checkSubscription` selects `isAnonymous` with the status and sets `isActive` from
   `hasPaidAccess`. That one change opens, for the chat route and everything it passes on: the
   daily message cap, the search and cover-letter caps (through `isSubscribed`), the paid models
   and the Opus default (through the status the route hands the model router), and the usage
   endpoint. Test each of those through the gate with the flag off and on, and a guest with the
   flag off.
4. Credits: the chat route meters platform credits only when payments are on. With payments off
   there is nothing to buy, and a metered user would stop at the monthly grant. Test that a user
   with no balance still gets an answer with the flag off, and is refused with it on. The credits
   endpoint and card show no balance wall when payments are off.
5. Tools: `create-alert`, `apply-job`, `interview-prep` and `submit-answers` select
   `isAnonymous` and call `hasPaidAccess`. Each test's fake row gains the field. Cases per tool:
   free user with the flag off passes, with the flag on is refused, guest with the flag off is
   refused. The alerts create route does the same through `checkSubscription`.
6. Sender: tests that a free user is sent with the flag off and skipped with it on. The existing
   "skips non-subscribers" case (`job-alerts.test.ts:532-540`) runs with the flag off today, so it
   must set the flag on. Then change the one condition at `job-alerts.ts:491` to call
   `hasPaidAccess`, with one import. The sender's row has no `isAnonymous`; guests cannot create an
   alert, which is what keeps `@hust.local` addresses out. Nothing else in that file changes.
7. Screens: `use-subscription`, the settings and profile pages and the four cards treat the user
   as paid when payments are off. The alerts card has no create form: it lists, pauses and
   deletes. Its "Pro feature" copy and the plan card's limits rows are reworded for payments off.
8. Prompt: the payments-off note in `packages/ai/src/payments.ts` says every feature, job alerts
   included, is available. Assert it in `prompts.test.ts`. Do not edit the authored prompt text.
9. E2E: `alerts.authed.spec.ts:23-34` expects 403 for a free user. The CI build has payments off,
   so it now expects 201, and the test deletes the alert it creates (the cap is 20 per user).
10. Deviations rows: payments off means paid access for signed-in users; an upstream port that
    touches the eligibility block in `work/job-alerts.ts` keeps the `hasPaidAccess` call.

What bounds AI spend after this, to state in `SELF_HOSTING.md`: Assay has no cap of its own. Only
users the operator admits can sign in, the chat route allows 30 requests a minute per user, and
the rest is whatever limit the AI provider account or a proxy in front of it enforces. An
operator who admits more than a few users should add one there. The build must keep `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED` unset for this behaviour.

Check: `pnpm test --testPathPatterns 'payments|subscription-gate|chat-route|user-alerts-route|create-alert|apply-job|interview-prep|submit-answers|job-alerts|prompts|model-router'`.

## Task 5: Pocket ID as a provider (spec section 2, D2, D3, D10, D14)

Files: `packages/auth/src/providers.ts`, `providers.test.ts`, `packages/auth/src/index.ts`,
`packages/auth/src/auth-options.test.ts`, `turbo.json`.

1. Tests first, in `providers.test.ts`: `getPocketIdConfig` returns null unless
   `POCKET_ID_ISSUER`, `POCKET_ID_CLIENT_ID` and `POCKET_ID_CLIENT_SECRET` are all set and not
   blank; it builds the discovery URL from an issuer with or without a trailing slash; the
   enabled-provider list includes `pocket-id` only then; its profile mapping returns
   `emailVerified: true` whatever the claim says (D14).
2. Wiring test, through `loadAuth` with the drizzle adapter mocked to better-auth's memory adapter
   (`better-auth/adapters/memory`; OAuth state is stored in the database). Serve the discovery
   document from a local `node:http` listener on 127.0.0.1 and point `POCKET_ID_ISSUER` at it. A
   `globalThis.fetch` stub does not work: better-auth runs outside Jest's sandbox and reads its
   own `fetch`. The document must carry `issuer`, `authorization_endpoint`, `token_endpoint`,
   `jwks_uri`, `id_token_signing_alg_values_supported` and `end_session_endpoint`; without the
   first, fourth and fifth there is no nonce and no automatic `openid` scope.
   - `POST sign-in/social` with `{ provider: "pocket-id", disableRedirect: true }` returns
     `{ url, redirect: false }` whose URL has `redirect_uri=<base>/api/auth/callback/pocket-id`,
     `code_challenge_method=S256`, a `code_challenge`, a `nonce`, a `scope` containing `openid`,
     and the client id.
   - The built provider's `createEndSessionURL()` returns null (read the provider from
     `(await auth.$context).socialProviders`). A plain sign-out call proves nothing, since it
     builds a provider URL only for a session whose user has that provider's account.
   - `trustedProviders` contains `pocket-id` when configured.
3. Implement: `getPocketIdConfig`; the `genericOAuth` plugin (from `better-auth/plugins`)
   registered only when it returns a config, with provider id `pocket-id`, scopes
   `openid profile email`, `disableProviderLogout: true` and the profile mapping; `pocket-id` in
   `trustedProviders` when configured. The plugin declares no schema, so nothing changes in the
   database, the migrate image or `drizzle-kit push`.

Check: `pnpm test --selectProjects auth`, with all of `better-auth-contract.test.ts` still green.

## Task 6: The two sign-in switches (D2, D9)

Files: `packages/auth/src/providers.ts` and its test, `packages/auth/src/index.ts`,
`auth-options.test.ts`, `apps/web/app/api/auth-providers/route.ts` and a new test,
`apps/web/app/try/page.tsx`, `turbo.json`.

1. Two pure parsers in `providers.ts`, `isEmailPasswordEnabled(env)` and `isGuestEnabled(env)`:
   anything but `false` (trimmed, any case) means on. Test them. Every reader uses these.
2. Wiring tests through `loadAuth`. With `AUTH_EMAIL_PASSWORD_ENABLED=false`: `sign-up/email`
   answers 400 `EMAIL_PASSWORD_SIGN_UP_DISABLED`, `sign-in/email` answers 400
   `EMAIL_PASSWORD_DISABLED`, and `request-password-reset`, `reset-password` and `change-password`
   answer 404. With the setting unset, assert only that sign-up is not refused with the disabled
   code (on the memory adapter).
3. With `AUTH_GUEST_ENABLED=false`, `sign-in/anonymous` answers 404, and the `anonymous` plugin is
   still registered. The plugin stays because it is what adds `isAnonymous` to the session user:
   without it an existing guest would read as a normal user, and the guest checks in Task 4 and
   the account move on sign-up would stop working.
4. Implement in `index.ts`: `emailAndPassword.enabled`, and `disabledPaths` holding
   `/request-password-reset`, `/reset-password` and `/change-password` when email and password is
   off, plus `/sign-in/anonymous` when guests are off.
5. `GET /api/auth-providers` returns `{ providers, emailPassword, guest }`. Test the values for
   unset, `false` and anything else.
6. `/try` is a client page. It asks `/api/auth-providers` first and goes straight to `/login` when
   `guest` is false, without the "couldn't start a guest session" message.

Check: `pnpm test --testPathPatterns 'packages/auth|auth-providers'`, `pnpm lint`.
`tests/e2e/auth.setup.ts` signs up by email, so it needs both settings unset, which is the default.

## Task 7: Login and account screens (spec section 2)

Files: new `apps/web/lib/sign-in-options.ts` and its test; `apps/web/app/(auth)/login/page.tsx`,
`apps/web/components/settings/connected-accounts-card.tsx`,
`apps/web/components/onboarding/onboarding-wizard.tsx` and `onboarding-gate.tsx`,
`apps/web/app/(dashboard)/settings/page.tsx`, `apps/web/lib/auth-errors.ts` and its test,
`apps/web/lib/startup-checks.ts`.

1. A pure helper decides what the screens show from the `/api/auth-providers` answer: the primary
   provider (Pocket ID when enabled, else LinkedIn when enabled), whether the email form, the
   sign-up toggle and the "First time?" line show, which providers the connected-accounts card
   lists, whether onboarding has a LinkedIn step, and whether the set-password card shows. Test
   it. No unit test renders these screens today and the unit project only matches
   `apps/web/lib/**/*.test.ts`, so the decision lives where it can be tested.
2. `authErrorMessage(code, options)` gains the flags. Tests first: `unable_to_link_account` and
   `unable_to_create_user` do not name LinkedIn or email when they are off; `signup_disabled` has a
   message; `access_denied` reads as a refusal when Pocket ID is the provider.
3. Login page: uses the helper. Pocket ID button in the primary slot; email form, separator and
   sign-up toggle hidden when `emailPassword` is false.
4. Connected accounts: lists enabled providers plus any the user already has, adds Pocket ID,
   drops the primary badge and "Your LinkedIn account is always required".
5. Onboarding wizard and gate, and the settings page: client components, so each reads
   `/api/auth-providers` and follows the helper.
6. Startup checks: stop recommending the LinkedIn variables when Pocket ID is configured. Warn when
   email and password is off and no provider is enabled, since nobody could sign in.
7. Left as they are: the reset-password and verify-email pages (reachable only from emails), and
   the guest banner's links (they lead to a login page with the form hidden).
8. Read `.claude/rules/web-ui.md` first. Check the screens in a browser at phone and desktop
   widths with the settings on and off, on the local stack.

Check: `pnpm test --testPathPatterns 'sign-in-options|auth-errors|startup'`, `pnpm check-types`,
`pnpm lint`. `tests/e2e/auth.spec.ts:37` and `chat.spec.ts:26` expect "Continue with LinkedIn" and
stay green because CI configures LinkedIn and leaves the new settings unset.

## Task 7b: Langfuse trace hygiene (spec section 6, D17)

Files: `apps/web/instrumentation.ts`, a new `apps/web/lib/langfuse-span-filter.ts` and its test,
`packages/ai/src/tools/get-user-profile.ts` and its test, `docs/internal/SELF_HOSTING.md`.

1. Test first: a pure `shouldExportAiSpan` keeps a span produced by the AI SDK and drops a web
   request span. Before writing it, record one real trace locally (or read the AI SDK's telemetry
   source) to see which attribute or instrumentation scope tells the two apart. Do not guess it.
2. Pass it to `new LangfuseSpanProcessor({ shouldExportSpan })`. The option exists in the
   installed `@langfuse/otel` types.
3. Test first: the `getUserProfile` result has no `email` key. Then leave it out of the returned
   row. Check that no prompt or tool reads the email from that result (none found on 2026-12-04).
4. Docs: the three Langfuse settings and the two `OTEL_*_EXPORTER=none` settings, and that a
   Langfuse prompt named `orchestrator-system` replaces the built-in one.

Check: `pnpm test --testPathPatterns 'langfuse-span-filter|get-user-profile'`, `pnpm lint`. On the
local stack with Langfuse keys set, one chat produces a trace and a page load does not.

Not in this task: Sentry and PostHog (D18).

## Task 7c: Langfuse SDK 6 and export-error logging (added 2026-12-04, from Task 9)

Task 9 found that no trace reached a self-hosted Langfuse behind a proxy: `@langfuse/otel` 4.6.1
sends header names with underscores, the proxy answered 400, and nothing was logged. The owner
approved this task on 2026-12-04.

Files: `apps/web/package.json`, `packages/ai/package.json`, `pnpm-lock.yaml`,
`apps/web/instrumentation.ts`, a new `apps/web/lib/otel-error-log.ts` and its test,
`apps/web/.env.example`, `docs/internal/SELF_HOSTING.md`, `.claude/rules/env-startup.md`,
`docs/upstream-review/deviations.md`.

1. `@langfuse/client`, `@langfuse/otel` and `@langfuse/tracing` go from `^4.6.1` to `^6.2.0`. The
   code uses `prompt.get` and `shouldExportSpan` only, and both are unchanged in 6.
2. Test first: an export the exporter rejects on the batch path leaves an error line in the log.
   Then `logOtelErrors()` sets an error-level diag logger, called before `new NodeSDK` so that an
   `OTEL_LOG_LEVEL` setting replaces it.
3. Docs: SDK 6 needs Langfuse Cloud or a self-hosted server at 4.59.0 or later, and it sends
   gzip-compressed exports.

Check: `pnpm test --testPathPatterns 'langfuse|otel-error-log|prompts'`, the whole suite,
`pnpm check-types`, `pnpm lint`, `pnpm build`. On the local stack with the Langfuse keys set, one
chat produces a trace in Langfuse.

## Task 8: Docs pass

Files: `docs/internal/SELF_HOSTING.md`, `docs/internal/CRON_ENDPOINTS.md`,
`apps/web/.env.example`, `.claude/rules/auth-guests.md`, `env-startup.md`, `api-routes.md`,
`docs/upstream-review/deviations.md`.

- Corrections from the `v0.1.0` measurements: the container port is 3000; an `httpGet` probe
  cannot send HEAD, with the exec probe written out; Postgres TLS goes in the URL as
  `sslmode=verify-full` with `NODE_EXTRA_CA_CERTS`, and `PGSSLMODE` is ignored;
  `/api/inbox/cron-sync` answers 200 with a `failed` count, unlike the other endpoints;
  `OPENROUTER_API_KEY` set means OpenRouter is used; `ANTHROPIC_BASE_URL` must end in `/v1` and be
  set at process start.
- Alerts: the cron table is in UTC and is the repo's default. Only the instant of a run matters, so
  a scheduler may run them in a local time zone, and a retry should resend the same `windowEnd`.
- Cleanup: delete mode assumes the sync keeps refreshing rows. A source that no sync reaches ages
  out after 90 days, so keep the default dry-run until full syncs complete.
- Pocket ID: the callback URL to register, and the two provider settings the linking and
  verified-email decisions rest on (sign-up closed, users unable to change their own email).
- No guard test ties these docs or `.env.example` to the code. The tests that do read settings are
  `sync-env.test.ts` (Task 2) and `turbo-env.test.ts` (the `BETTER_AUTH_*` names only).

## Task 9: Verification of the whole change

1. `TZ=UTC pnpm test`, `pnpm check-types`, `pnpm lint`, `pnpm build`.
2. The workspace's env templates (outside this repo) gain the new settings. The owner copies them
   into the real env files, which agents cannot read or write.
3. Rebuild the local Docker stack. With every new setting unset, sign up by email and start a
   guest session, to show nothing changed.
4. With the settings on, a sign-in round trip against Pocket ID. This needs the owner: a client
   whose redirect URI is `http://localhost:8443/api/auth/callback/pocket-id`, and its three values
   in the workspace env. It settles what nobody has checked: that Pocket ID echoes the nonce (if
   not, the fix is `disableIdTokenNonceBinding`, decided then), what it does with a user outside
   the allowed group, and that the new user's email is stored as verified.
5. On the same stack: with `CLIENT_IP_HEADER` set, a forged `X-Forwarded-For` does not get past
   the sign-in limit, and a request without the header is keyed on its own address; email sign-up
   is refused; `/try` lands on the login page; a user with no subscription chats past ten
   messages, picks a paid model, creates an alert, and one alert run sends it to a local SMTP sink.

Rollout checks, recorded in the deployment issue in the owner's tracker and not verifiable here:
the headers as they arrive behind the proxy, a chat with tool calls and a CV parse through the
deployment's AI endpoint, and the screens under a read-only root.

## Task 10: Release

Confirm the `NEXT_PUBLIC_APP_URL` repository variable is set and
`NEXT_PUBLIC_HUST_PAYMENTS_ENABLED` is not. Push `develop`, wait for the full CI run, tag
`v0.2.0`, confirm both images and their digests in the run summary, and hand the two pinned
references to the deployment. The push and the tag each need the owner's yes. The `version` fields
in `package.json` were not bumped for `v0.1.0` and are left alone.
