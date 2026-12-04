# Public deployment: research notes

Evidence behind `docs/superpowers/specs/completed/2026-12-04-public-deployment.md` and its plan. Gathered on
2026-12-03 and 2026-12-04 at commit `687450e`. Line numbers drift: re-read before relying on one.

Labels: **measured** means run against the published `v0.1.0` `linux/amd64` images by digest, on
a throwaway Postgres 18, under emulation on an arm64 Mac. **code** means read in this repo.
**source** means read in the installed dependency under `node_modules`. **reported** means another
session said so and nobody here re-read it.

## The v0.1.0 images (measured)

- `assay-web:0.1.0@sha256:1a120b90c7acf793fa4ac8da1ddfac05dab4ae0eafacd526a0d47ae3122e8818`,
  `assay-migrate:0.1.0@sha256:93977619efb64beecf2891d7db6002cacf6d39ff13db412748a20d9f3ebdaefb`.
  Each index holds one `linux/amd64` image and an attestation manifest.
- Web: user 1001:1001, workdir `/app`, command `node apps/web/server.js`, Alpine, Node 26.13.1.
  The image sets `PORT=3000`.
- Migrate: user 1001:1001, command `timeout 300 node_modules/.bin/drizzle-kit push`. It reads
  `DATABASE_URL` only.
- Web has `node`, BusyBox `sh` at `/bin/sh`, `wget` and `nc`. No `curl`, no `bash`, no `ioredis`.
- Read-only root, uid 1001, all capabilities dropped, writable `/tmp` and
  `/app/apps/web/.next/cache`: the web image boots and serves health. `.next/cache` does not exist
  in the image. Migrate under the same settings applies the schema, and a second run reports no
  changes (28 tables). Only boot and health were exercised.
- Built-in hosts: the three public URL variables were set at build. `hust.so` still appears in 6
  files of `.next`, which is the deferred rename.
- `NEXT_PUBLIC_APP_URL` baked at build still triggers the startup warning unless it is also set at
  run time. The check reads `process.env` by a dynamic name.

## Health and probes

- code: GET `/api/health` is limited to 20 a minute per client address. HEAD runs the same checks
  with no limit (`apps/web/app/api/health/route.ts:77-131`).
- measured: BusyBox `wget --spider` sends GET and is limited. Node `fetch` with `method: "HEAD"`
  returned 200 for 30 of 30 while GET answered 429. A working exec probe:
  `node -e "fetch('http://127.0.0.1:3000/api/health',{method:'HEAD'}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"`

## Postgres TLS (measured)

- The driver is postgres-js (`packages/db/src/client.ts:12`).
- `sslmode` in the URL is honored. `PGSSLMODE` is ignored. A URL with no `sslmode` connects in
  clear text. `sslmode=require` encrypts without verifying the certificate.
- `sslmode=verify-full` with `NODE_EXTRA_CA_CERTS` pointing at a private CA works on both images.
  Without the CA both fail verification.
- Not checked: a certificate whose name does not match the URL host, a multi-certificate bundle,
  CA rotation.

## Client address

- code: six routes read the first `X-Forwarded-For` entry, else `unknown` (the list is in the
  spec). `apps/web/proxy.ts` reads no forwarded header. The only stored address is
  `sessions.ip_address`, written by better-auth.
- measured: forgeable. With the bucket spent, a made-up `X-Forwarded-For` got 200.
- source: Next.js sets `x-forwarded-for` to the socket's remote address when the header is absent
  (`next/dist/server/base-server.js:604`).
- source, better-auth 1.7.28: `getIPFromHeader` returns null for a header with more than one
  address unless `trustedProxies` is set (`@better-auth/core/dist/utils/ip.mjs:188-208`). `getIP`
  falls back to `127.0.0.1` only in development and test. The rate limiter then uses one shared
  key per path and warns once (`better-auth/dist/api/rate-limiter/index.mjs:242-248`). The limiter
  is on in production (`context/create-context.mjs:172`): 100 per 10 s, with 3 per 10 s on
  sign-in, sign-up and password paths.
- code: 22 tests mock `../rate-limit` whole, so a helper exported from that module would be
  undefined in them.
- code: `turbo/no-undeclared-env-vars` is a warning and the web app lints with
  `--max-warnings 0`, so a `process.env` read of a name missing from `turbo.json` fails lint.

## Sign-in

- source: `genericOAuth` registers no endpoints of its own and uses `sign-in/social` and
  `callback/:id` (`better-auth/dist/plugins/generic-oauth/index.mjs:105-106`). It is exported
  from `better-auth/plugins`. Options include `providerId`, `discoveryUrl`, `clientId`,
  `clientSecret`, `scopes`, `pkce` (on by default), `disableProviderLogout`,
  `disableIdTokenNonceBinding`, `mapProfileToUser`. It declares no schema.
- source: the mapped profile is spread after the defaults, so `mapProfileToUser` can set
  `emailVerified` (`generic-oauth/index.mjs:178-185`).
- source: a nonce is added only when discovery gives `issuer` and `jwks_uri`; `openid` is added
  automatically only when `id_token_signing_alg_values_supported` is not empty.
- source: `sign-in/social` accepts `disableRedirect` and returns `{ url, redirect: false }`.
- source: linking an existing user is refused when the provider is neither trusted nor reporting a
  verified email, or when the local email is unverified (`oauth2/link-account.mjs:168-172`).
- source: only sign-in and sign-up by email check `emailAndPassword.enabled`
  (`EMAIL_PASSWORD_DISABLED`, `EMAIL_PASSWORD_SIGN_UP_DISABLED`). `/request-password-reset` checks
  only that a sender exists. `disabledPaths` answers 404 for an exact path
  (`better-auth/dist/api/index.mjs:169-171`).
- source and code: `isAnonymous` is added to the session user by the `anonymous` plugin and is not
  in `packages/auth/src/user-fields.ts`. Without the plugin an existing guest reads as a normal
  user.
- code: `better-auth-contract.test.ts` loads the real better-auth through Node's own loader. A
  `globalThis.fetch` stub set in the test is not the `fetch` that module sees (checked with a
  probe). A memory adapter exists at `better-auth/adapters/memory`. `getIP` is exported from
  `better-auth/api`.
- code: no unit test renders the login page, the connected-accounts card or the onboarding
  wizard. The unit project matches `apps/web/lib/**/*.test.ts` only.
- code: `emailVerified` is checked in two places, the email greeting
  (`packages/auth/src/email-greeting-name.ts:22`) and organization invitation emails
  (`apps/web/app/api/organizations/[orgId]/members/route.ts:254`).
- code: two faults with email and password on. The forgot-password form posts to
  `/api/auth/forget-password` (`login/page.tsx:309`), and the mounted path is
  `/request-password-reset`. The set-password card posts to `/api/auth/set-password`, which is
  server-only. Not run.
- reported, from Pocket ID's public configuration: PKCE with S256 and a client secret, RS256 ID
  tokens, an `email_verified` claim, an end-session endpoint at `/api/oidc/end-session`, sign-up
  disabled, own-account edits disabled, email verification optional.
- Unknown until a live round trip: whether Pocket ID echoes the nonce in the ID token, and what it
  does with a user outside the allowed group.

## Subscription checks and payments

- code: the flag is `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED`. `apps/web/lib/payments.ts:26` reads it once
  at import; `packages/ai/src/payments.ts:11` reads it on each call. The repository has no variable
  for it, and `release-image.yml:91` passes that variable to the build, so the image has payments
  off.
- code, the gates: `apps/web/lib/subscription-gate.ts:33-39` (used by the chat route at `:131`,
  `:213`, `:228`, `:250`, the usage route and the alerts route), `packages/ai/src/tools/`
  `create-alert.ts:77`, `apply-job.ts:41`, `interview-prep.ts:48`, `submit-answers.ts:43`,
  `packages/ai/src/model-router.ts:147`, `packages/triggers/src/work/job-alerts.ts:491`, and the
  screens (`use-subscription.ts:66`, `settings/page.tsx:52`, the alerts, subscription, model and
  credits cards).
- code: the chat route refuses a platform-model call when the credit balance is spent
  (`apps/web/app/api/ai/chat/route.ts:224-240`). The monthly grant is 1,000 credits free and
  30,000 paid, at 1,000 credits per dollar.
- code: `packages/triggers` already depends on `@ever-hust/ai` and imports its subpaths from the
  `work` files, so the sender's new import adds no cycle. Jest already maps `@ever-hust/ai/*`.
  The `./payments` export is missing from `packages/ai/package.json`.
- code: the alerts card only lists, pauses and deletes. The alert cap is 20 per user.
- code: CI and the E2E job build with payments off.

## Model routing

- code: the platform path uses OpenRouter whenever `OPENROUTER_API_KEY` is set and direct
  Anthropic only when it is not (`packages/ai/src/model-router.ts:73-98`). Defaults are
  `hust:anthropic/claude-sonnet-5.5` for free and `hust:anthropic/claude-opus-5.5` for paid.
- measured, with the repo's installed `@ai-sdk/anthropic` against a local listener: with
  `ANTHROPIC_BASE_URL` ending in `/v1`, a call is `POST /v1/messages` with the key in `x-api-key`
  and `anthropic-version: 2023-06-01`. Both variables must be set when the process starts.
- code: saved keys resolve through `LEGACY_MODEL_KEYS` (`packages/plugin/src/index.ts:167-185`).
  The old own-key entry is `anthropic:claude-haiku-4-5-20251001`.
- code: the CV parser calls `generateObject` on Haiku with no sampling parameters
  (`packages/cv-parser/src/index.ts:288-296`). An organization `temperature` between 0 and 1 can
  reach the chat model (`packages/ai/src/agents/orchestrator.ts:99-101`).
- checked 2026-12-04 against OpenRouter's public model list: `anthropic/claude-haiku-5.5` exists.
- Price of Claude Haiku 5.5: $0.10 input and $0.50 output per million tokens up to a 100K-token
  prompt, $0.50 and $2.50 beyond. Confirmed on Anthropic's pricing page on 2026-12-04 by the
  session that built Task 1. `packages/ai/src/credits.ts` holds one price per model, so a prompt
  over 100K tokens is metered at a fifth of its cost.

## Job sync, alerts and cleanup

- code: full mode sends no `siteCategories` (`packages/triggers/src/ingest/config.ts:217-226`), and
  the route refuses it there (`apps/web/lib/jobs-sync-route.ts:79-90`). `buildSyncPlan` is also
  called by the Trigger.dev runner (`sync-runner.ts:219`).
- code, Trommel: categories narrow the default source selection in list mode too
  (`trommel/apps/api/src/jobs/jobs.service.ts:751-764`). An unknown category is a 400 there; Assay
  drops unknown values before sending.
- code: `sync-env.test.ts` fails for a sync setting missing from `turbo.json`.
  `jobs-sync-cronjob.test.ts:62` pins the example CronJob's `20 */6 * * *`.
- code: single-flight is per mode and per process, so a keyword run and a full run can overlap.
  Writes are ordered to avoid deadlocks.
- code: an alert run uses one instant, `windowEnd`, and no hour of the day
  (`work/job-alerts.ts:443`, `:469`). A job is announced when its posting date is no more than 3
  days before the start of the digest period it was stored in (`:120-134`). So the time from
  posting to discovery has to stay under 72 hours.
- code: the sync reads Trommel's completeness block (`packages/jobs-api/src/stream.ts:22-56`,
  `ingest/run-sync.ts:339-341`), and nothing that deletes consults it. Cleanup has two rules
  (`work/cleanup.ts:155-163`): the job's own expiry has passed, or it is both older than 90 days
  (or undated) and unseen for 90 days. The default mode is dry-run. A source no sync reaches shows
  as stale after 10 days (`job-store.ts:241`).
- code: `/api/inbox/cron-sync` answers 200 with a `failed` count
  (`apps/web/app/api/inbox/cron-sync/route.ts:39`).

## Added while building (2026-12-04, at commit `55a59b9`)

- source, better-auth 1.7.28: an existing user links only when the local email is verified.
  `requireLocalEmailVerified` defaults to true (`better-auth/dist/oauth2/link-account.mjs:171-172`),
  and the refusal is `account not linked`.
- source: `disabledPaths` compares the whole normalized path (`better-auth/dist/api/index.mjs:169-171`).
  So `/reset-password` in the list does not stop `GET /reset-password/:token`, and
  `/send-verification-email` is not in the list.
- code: only the five social providers' credentials decide whether each is registered
  (`packages/auth/src/index.ts:137-160`). Neither sign-in switch touches them.
- code: `JOBS_SYNC_FULL_SITE_CATEGORIES` is parsed with an empty fallback
  (`packages/triggers/src/ingest/config.ts:98-110`, `:149`). A list of unknown values only is
  empty, and the full sync then queries every source.
- code: `packages/triggers/src/work/batch-evaluate.ts:122-129` selects the stored
  `subscriptionStatus` and hands it to `getModelForUser`, which compares it inline
  (`packages/ai/src/model-router.ts:147-148`). With payments off a user with no subscription is
  evaluated on the free default.
- code: `shouldExportAiSpan` keeps a span only when its tracer is named `ai`
  (`apps/web/lib/langfuse-span-filter.ts`). Not verified: how Langfuse shows an AI span whose
  parent request span was not exported.
- reported, from the owner's deployment path on 2026-12-04, not re-run in this repo:
  - Through the public proxy the app receives the trusted header equal to the real client, and
    `X-Forwarded-For` as `<real client>, <proxy peer>`.
  - A forged trusted header sent from the internet is refused by the proxy.
  - A forged `X-Forwarded-For` arrives as the first entry.
  - A client that reaches the inner gateway directly can send its own copy of the trusted header.
- Still open, for Task 9 or the rollout: whether Pocket ID returns the nonce in the ID token (if
  not, `disableIdTokenNonceBinding: true`), what Pocket ID does with a user outside the allowed
  group, a real chat and a CV parse on Haiku 5.5 through the deployment's AI endpoint, and a trace
  arriving in Langfuse.

## Release

- code: `.github/scripts/check-release.sh` requires a tag of the form `v1.2.3` and a non-blank
  `NEXT_PUBLIC_APP_URL` repository variable. There is no changelog, and the `version` fields in
  `package.json` were not bumped for `v0.1.0`.
