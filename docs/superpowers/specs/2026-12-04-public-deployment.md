# Public deployment: what Assay needs before it goes on the internet

Date: 2026-12-04. Status: decisions made, and the plan approved by the owner on 2026-12-04. Tasks 1
to 8 are built and committed locally on `develop`, not pushed. Task 9 (verification) ran on
2026-12-04 and added Task 7c. Task 10 (release) is outstanding. Fork-only (not in upstream `ever-co/ever-hust`). Target release: `v0.2.0`.

Plan: `docs/superpowers/plans/2026-12-04-public-deployment.md`.
Evidence: `docs/superpowers/research/2026-12-04-public-deployment.md`.

## Goal

`v0.1.0` runs, but it is not safe or usable as the owner will deploy it: public behind a reverse
proxy, sign-in through Pocket ID, payments off, job sync against an in-cluster Trommel. After this
work a `v0.2.0` image can be deployed that way with settings only.

The smallest change that meets it is six code changes, each behind a setting whose default keeps
today's behaviour, plus the docs that describe them.

## Owner decisions

Made on 2026-12-03 and 2026-12-04. Each was the owner's own answer in the Assay session unless it
says relayed, which means another session reported it and the owner has not contradicted it.

- D1. Assay is public, behind Cloudflare and a gateway.
- D2. Sign-in is through Pocket ID. Email and password is off in production through a new
  setting. Tests and local development keep it on.
- D3. An existing account with the same email links automatically on a Pocket ID sign-in.
  Clarified on 2026-12-04: it links only when its own email is verified, which is better-auth
  1.7.28's default (`requireLocalEmailVerified`); an email-and-password account whose email was
  never verified is answered `account_not_linked`, and the deployment starts with an empty
  database, so no such account exists there.
- D4. Job alerts are open to every user when payments are off.
- D5. The full job sync starts off (`JOBS_SYNC_FULL_ENABLED=false`).
- D6. The AI key is a dedicated proxy key in `ANTHROPIC_API_KEY`, with `ANTHROPIC_BASE_URL` at an
  in-cluster proxy. `OPENROUTER_API_KEY` stays unset. No code change.
- D7. SMTP will be configured. No code change.
- D8. `work/job-alerts.ts` may be edited for the sender's eligibility check: one import and one
  condition, with a `deviations.md` row telling later ports to keep the call.
- D9. Guests are off in production through a new setting. Tests and local development keep them on.
- D10. Sign-out ends the Assay session only. The Pocket ID session is left alone.
- D11. Claude Haiku 4.5 is replaced by Claude Haiku 5.5 (`claude-haiku-5-5`) everywhere. The old
  catalog keys keep resolving, so a saved model preference is not orphaned.
- D12. Job alerts go out at 08:00 US Eastern, with the evening run at 18:00 and the weekly run on
  Monday at 08:00. No code change: a run uses one instant, `windowEnd`, and no hour of the day.
- D13. Once on, the full sync runs every 24 hours in the deployment's scheduler. The 3-day alert
  grace window then holds through one missed run, and the window is not changed.
- D14 (relayed). Assay treats a user who signs in through Pocket ID as having a verified email,
  whatever `email_verified` claim Pocket ID sends.
- D15. With payments off, every signed-in user who is not a guest has paid access: no daily
  message cap, no search or cover-letter cap, the application agent and interview prep, the paid
  models, and Claude Opus 5.5 as the default model. The chat and search part was relayed; the rest
  was answered in the Assay session. Assay then has no spending cap of its own. What bounds
  spend is who may sign in (the owner alone at first), the chat route's limit of 30 requests a
  minute per user, and whatever limits the AI provider account has. The deployment's proxy key
  carries no quota of its own. The owner accepted this for a single user (relayed); revisit it
  before other users are admitted.
- D16 (relayed). An inbox sync run that reports failed mailboxes is logged and does not fail the
  scheduled job. That is the scheduler's behaviour. The route keeps answering 200 with a count.

- D17 (relayed). Langfuse tracing is turned on in the deployment. It needs settings only, and two
  small changes go with it so traces do not collect what they should not (design section 6).
- D18 (relayed). Sentry is deferred to its own plan after `v0.2.0`, and PostHog stays off. Sentry does not start today, and
  wiring it as written would record page text unmasked.

D3 and D14 rest on two Pocket ID settings staying as they are: sign-up closed, and users unable to
change their own email. If either were opened, anyone could claim an address, be linked to the
account that owns it and be treated as verified. Access is granted per user in Pocket ID (relayed).
Assay does not read roles or the `groups` claim.

## Current state (verified on 2026-12-03 and 2026-12-04)

Client address:

- Six routes key a rate limit on the first `X-Forwarded-For` entry, else the string `unknown`:
  `api/health` (GET), `api/auth/[...all]` (POST), `api/branding/resolve`, `api/jobs/map`,
  `api/jobs/[id]`, `api/jobs/search`. No other code reads a client address.
- Measured on the `v0.1.0` image: with the limit spent, the same request with a made-up
  `X-Forwarded-For` answers 200.
- Next.js fills `X-Forwarded-For` with the socket address when the header is absent
  (`next/dist/server/base-server.js:604`).
- Better Auth 1.7.28 has its own rate limiter, on in production. It trusts `X-Forwarded-For` only
  when the header holds exactly one address. Otherwise every visitor shares one bucket per path:
  3 sign-ins per 10 s and 100 other requests per 10 s. The app sets no `advanced.ipAddress`.
- Reported about the deployment, not measured here: the gateway appends to `X-Forwarded-For`, and
  Cloudflare sets `cf-connecting-ip`, overwriting any value the visitor sent.

Sign-in:

- `packages/auth/src/index.ts` enables email and password with required verification, five social
  providers gated on their credentials (`providers.ts`), and the `anonymous` plugin for guests.
  There is no generic OIDC provider and no setting that turns email and password or guests off.
- Better Auth's `genericOAuth` plugin uses the core endpoints. The redirect URI is
  `<BETTER_AUTH_URL>/api/auth/callback/<providerId>`, and the client calls
  `signIn.social({ provider })` with no client plugin.
- An existing email links only when the provider is in `trustedProviders` or sends
  `email_verified`, and the local email is verified.
- Turning `emailAndPassword.enabled` off refuses sign-up and sign-in by email. It does not stop
  `/request-password-reset`, `/reset-password` or `/change-password`.
- The `anonymous` plugin is what adds `isAnonymous` to the session user.
- LinkedIn is assumed primary in the login page, the connected-accounts card, the onboarding
  wizard and two error messages.
- Any visitor can start a guest session at `/try` and use the chat on the platform AI key.
- Reported from Pocket ID's public configuration, not read here: PKCE with S256 and a client
  secret, RS256 ID tokens, an `email_verified` claim, an end-session endpoint, sign-up disabled,
  own-account edits disabled, email verification optional.

Subscription checks:

- The payments flag is `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED`, a build-time value. The repository has
  no variable for it, so the published image is built with payments off.
- With payments off the code still applies every free-tier limit, and the chat route still meters
  platform credits against a monthly grant that cannot be topped up.
- The checks are written out in each place: `checkSubscription` (chat, usage, alerts), four chat
  tools, the model router's input, the alert sender, and the settings screens.
- A standing rule says not to edit `work/job-alerts.ts`, because upstream changes it often. The
  sender's check is inline there, with no hook from outside.

Full sync:

- Full mode sends no `siteCategories`, and the sync route refuses the field in full mode.
- Trommel narrows its default source list by `siteCategories` in list mode too. No Trommel change
  is needed.
- An incomplete sync cannot cause wrong deletion. Cleanup removes a job only when its own expiry
  has passed, or when it is both older than 90 days and unseen for 90 days. Its default is dry-run.
- An alert announces a posting only when it was posted no more than 3 days before the digest
  period it was stored in.

## Design

### 1. Client address

- New setting `CLIENT_IP_HEADER`, for example `cf-connecting-ip`.
- New file `apps/web/lib/client-ip.ts` exporting `clientIp(req: Request): string`. It is a
  separate file because more than 20 tests replace the whole `rate-limit` module with a mock.
  - Setting present: return that header's trimmed value and ignore `X-Forwarded-For`.
  - Setting present, header absent: return the rightmost `X-Forwarded-For` entry, which is the
    peer the nearest proxy saw, or the socket address when there is no proxy. In-cluster callers
    and probes get their own bucket and are not refused.
  - Setting absent: today's behaviour, so local development and existing tests are unchanged.
- The six routes call `clientIp(req)`.
- `packages/auth/src/index.ts` passes the same header to Better Auth as
  `advanced.ipAddress.ipAddressHeaders` when the setting is present. This ends the shared-bucket
  fallback for traffic that carries the header.
- `startup-checks.ts` warns in production when the setting is absent.
- What the deployment owns, and `SELF_HOSTING.md` will say: the header is set and overwritten by a
  proxy the operator controls, nothing after it removes the header, and any path that reaches the
  app without that proxy strips a client-supplied copy. Assay does not check which peer sent the
  header.

### 2. Sign-in

- Settings `POCKET_ID_ISSUER`, `POCKET_ID_CLIENT_ID`, `POCKET_ID_CLIENT_SECRET`. The provider is on
  only when all three are set.
- `providers.ts` gains `getPocketIdConfig(env)`, and the enabled-provider list includes
  `pocket-id`.
- `index.ts` adds `genericOAuth` with `providerId: "pocket-id"`, the discovery URL built from the
  issuer, scopes `openid profile email`, PKCE left on, `disableProviderLogout: true` (D10), a
  profile mapping that sets `emailVerified: true` (D14), and `pocket-id` in `trustedProviders`
  (D3).
- Setting `AUTH_EMAIL_PASSWORD_ENABLED`. Anything but `false` means on. When `false`:
  `emailAndPassword.enabled` is false, and `disabledPaths` lists `/request-password-reset`,
  `/reset-password` and `/change-password`.
- Setting `AUTH_GUEST_ENABLED` (D9). Anything but `false` means on. When `false`, `disabledPaths`
  also lists `/sign-in/anonymous`. The plugin stays registered, so `isAnonymous` and the move of a
  guest's work on sign-up keep working for any guest that already exists. `/try` sends the visitor
  to the login page.
- `GET /api/auth-providers` returns `{ providers, emailPassword, guest }`. The screens decide what
  to show through one tested helper: a Pocket ID button in the primary slot when it is enabled;
  the email form, the separator and the sign-up toggle hidden when `emailPassword` is false; the
  connected-accounts card limited to enabled providers, without "Your LinkedIn account is always
  required"; no "Connect LinkedIn" onboarding step when LinkedIn is not enabled; no set-password
  card when email and password is off.
- `auth-errors.ts` gets wording that does not name LinkedIn or email when they are off, a message
  for `signup_disabled`, and a refusal message for `access_denied`.
- `startup-checks.ts` stops recommending LinkedIn when Pocket ID is configured, and warns when
  email and password is off and no provider is enabled.

### 3. Paid access when payments are off

- One check, `hasPaidAccess({ subscriptionStatus, isAnonymous })`, in
  `packages/ai/src/payments.ts`: true when the status is `active` or `past_due`, or when payments
  are off and the user is not a guest. `packages/ai` exports `./payments`.
- `checkSubscription` uses it, which opens the message cap, the search and cover-letter caps and
  the paid models for the chat route. The four gated chat tools and the alert sender call it
  directly. The settings screens follow the flag the web code already reads.
- The chat route meters platform credits only when payments are on.
- Guests keep the free limits and are refused alerts, so the sender never mails a `@hust.local`
  address.
- The sender change is one import and one condition in `work/job-alerts.ts` (D8).

### 4. Full sync narrowed to site categories

- Setting `JOBS_SYNC_FULL_SITE_CATEGORIES`. Empty means today's behaviour. Unknown values are
  dropped with a warning, as the keyword setting does.
- `buildSyncPlan` sends `siteCategories` in full mode when the list is not empty. A value in the
  request body wins over the setting. The Trigger.dev full task uses the same planner.
- The sync route accepts `siteCategories` in full mode, so one narrowed run can be started by hand.
- The repo's own schedules stay at every 6 hours. The docs explain how the interval relates to the
  3-day alert window (D13).

### 5. Claude Haiku 5.5

- The direct-Anthropic fallback and the route map in `packages/ai/src/model-router.ts`, the CV
  parser and both catalog entries in `packages/plugin/src/index.ts` move to Haiku 5.5. The catalog
  keys become `hust:anthropic/claude-haiku-5.5` and `anthropic:claude-haiku-5-5`.
- `LEGACY_MODEL_KEYS` maps the old keys `hust:anthropic/claude-haiku-4.5` and
  `anthropic:claude-haiku-4-5-20251001` to them, so a stored `aiModel` keeps working.
- `packages/ai/src/credits.ts` gets the Haiku 5.5 price: $0.10 input and $0.50 output per million
  tokens for prompts up to 100K tokens (Anthropic's pricing page, confirmed 2026-12-04). Above
  that the price is $0.50 and $2.50. The credit table holds one price per model, so a prompt over
  100K tokens is metered at a fifth of its cost. With payments off nothing is metered. The
  4.5 rows are removed.
- `DEFAULT_AI_MODEL` in `ci.yml` is read by nothing that runs, so the line is removed.
  `docs/PRD.md` is upstream's document and is left alone.
- With `OPENROUTER_API_KEY` unset, the ids Assay sends are `claude-sonnet-5-5`, `claude-opus-5-5`
  and `claude-haiku-5-5`. The CV parser always calls Anthropic directly.

### 6. Langfuse trace hygiene

Current state, read in code on 2026-12-04: `apps/web/instrumentation.ts:63` creates
`LangfuseSpanProcessor()` with no options, so every span the Node SDK produces is exported,
including each web request with its full URL and query string (a chat deep link or an invitation
token). The `getUserProfile` tool returns the whole user row, email included
(`packages/ai/src/tools/get-user-profile.ts:67-73`), to the model and so into traces.

- The span processor gets a `shouldExportSpan` filter that keeps the AI SDK's spans and drops the
  rest.
- `getUserProfile` leaves the email out of its result.
- Chat text and tool results stay in traces. Masking them is a decision for when a second user is
  admitted.
- `SELF_HOSTING.md` says: set `LANGFUSE_BASE_URL` explicitly, set `OTEL_METRICS_EXPORTER=none` and
  `OTEL_LOGS_EXPORTER=none`, and a Langfuse prompt named `orchestrator-system` with the label
  `production` replaces the built-in system prompt.

### Docs

`apps/web/.env.example`, `docs/internal/SELF_HOSTING.md`, `docs/internal/RATE_LIMITING.md`,
`docs/internal/CRON_ENDPOINTS.md`, the matching files under `.claude/rules/`, and one row per
change in `docs/upstream-review/deviations.md`. `SELF_HOSTING.md` also gets the corrections found
on the way, listed in the plan's Task 8.

## As built (2026-12-04)

What the code does beyond the design above, or differently. Each item was read in the code.

- Client address. A trusted header value that is not exactly one IP address is treated as absent.
  A `CLIENT_IP_HEADER` that is not a valid header name stops the server at startup.
- Pocket ID. `requireIdTokenVerification` is on, so a discovery document without an issuer or a
  key set disables the provider. The startup check warns in production when `POCKET_ID_ISSUER` is
  not `https`.
- Sign-in switches. Only the literal `false` turns one off, and the startup check warns in
  production about a value that is neither `true` nor `false`. With email and password off,
  `POST /send-verification-email` and `GET /reset-password/:token` still answer. Neither can
  create or change a credential.
- The other social providers. The switches do not touch LinkedIn, GitHub, Google, Facebook and
  Twitter. Each stays enabled while its credentials are set, and anyone with an account there can
  then create an Assay user. D2 holds only while the deployment leaves all five unset.
- Full sync. If every value in `JOBS_SYNC_FULL_SITE_CATEGORIES` is unknown, the list is empty and
  the full sync runs against every source, with only a warning in the log.
- Payments off. `work/batch-evaluate.ts` passes the stored subscription status to the model
  router, so background batch evaluation runs on the free default (Sonnet 5.5), not Opus. It was
  not in the plan and is not changed. The credits endpoint writes no monthly grant.
- Langfuse. The filter keeps spans from the tracer named `ai` and drops request and outgoing
  fetch spans. A manual Langfuse span added later is dropped unless the filter is extended.
- Langfuse SDK (Task 7c, added after Task 9). The `@langfuse/*` packages are at major 6, not 4.
  Major 4 sent header names with underscores, a proxy in front of Langfuse answered 400, and no
  trace arrived. Major 6 needs a self-hosted Langfuse at 4.59.0 or later. A rejected export is
  now logged at error level; before, it was dropped silently.
- `apps/web/next-env.d.ts` is untracked and ignored.

Open until Task 9 or the rollout:

- What Pocket ID does with a user outside the allowed group.
- A real chat and a CV parse on Haiku 5.5 through the deployment's AI endpoint.
- Settled in Task 9: Pocket ID returns the nonce, so `disableIdTokenNonceBinding` is not needed.
  A trace arrives in Langfuse with SDK 6. The chat's top span carries a parent id for the request
  span, which is not exported.

## Out of scope

- The code rename to Assay, a docs image, storage for CV uploads.
- Sentry and PostHog (D18). Neither sends anything today, and the content security policy names
  no host for either.
- Reading Pocket ID roles or groups inside Assay.
- Two existing faults that only show when email and password is on: the forgot-password form posts
  to `/api/auth/forget-password`, which 1.7.28 does not mount, and the set-password card posts to a
  server-only endpoint. Read from code, not run.
- An organization AI config's `temperature` reaches the model. Current Claude models may refuse a
  non-default value. Existing behaviour, not checked against a live model.
- Trimming or validating `BETTER_AUTH_SECRET`, `EVER_JOBS_API_KEY`, `DATABASE_URL` and
  `HEALTH_CHECK_TOKEN` at boot. A review found no fail-open case.
- The stale-source report treating sources outside a narrowed full sync as stale after 10 days,
  and cleanup refusing delete mode while sources are stale.
- Better Auth's own limiter still uses one shared bucket for a request that carries no trusted
  header. Only callers that bypass the proxy are affected.
- IPv6 addresses in the app's own limiter are keyed whole, not by /64.

## Verification

- Unit tests for each change, listed per task in the plan. The ones that prove the goal:
  - A forged `X-Forwarded-For` does not change the bucket when `CLIENT_IP_HEADER` is set, through
    `applyRateLimit` and through Better Auth's `getIP`.
  - A real Better Auth instance, loaded through the app's own configuration against a local
    discovery document, returns an authorize URL carrying
    `redirect_uri=<base>/api/auth/callback/pocket-id`, an S256 `code_challenge`, a nonce and the
    `openid` scope.
  - With `AUTH_EMAIL_PASSWORD_ENABLED=false`, email sign-up and sign-in are refused and the three
    password paths answer 404. With `AUTH_GUEST_ENABLED=false`, the guest sign-in path answers 404.
  - With payments off, a user with no subscription passes every gate and is sent an alert, and a
    guest does not. With payments on, today's behaviour holds.
  - Full mode sends `siteCategories` only when the setting or the request names them.
- `pnpm check-types`, `pnpm lint` and the whole Jest suite with `TZ=UTC`.
- The local Docker stack rebuilt, with a sign-in round trip against Pocket ID. Nobody has run a
  code exchange against it: whether it echoes the nonce is unknown until then.
- Not verifiable here: the headers as they arrive behind the proxy, and a chat through the
  deployment's AI endpoint. Both are rollout checks.
