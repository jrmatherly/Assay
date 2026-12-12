# Self-hosting: what the web image needs

_Last updated: 2026-12-05_

This page is for the person who deploys the web image: which image to pull, what is fixed when it
is built, which environment keys the container reads, and which calls a scheduler must make. The
fork is named Assay. The code, the image's defaults and this page still say "Hust", because nothing
is renamed yet.

Every statement here was checked against the code on 2026-12-03, and the settings added for
`v0.2.0` on 2026-12-04. `ci.yml` passed on GitHub and `release-image.yml` published `v0.1.0` on
2026-12-03. Nothing has been deployed, and nothing has run against a Trigger.dev instance. A
statement that could not be checked says "Not verified".

A public deployment behind a proxy, with one identity provider and payments off, reads these
sections in order:

1. [Payments off](#payments-off) for what an image built without payments gives every user.
2. [Database TLS](#database-tls), [Client address](#client-address), [Sign-in](#sign-in) and
   [AI provider](#ai-provider) for the settings of the container.
3. [Running the container](#running-the-container) for the port, the probe and the volumes.
4. [Scheduled work without Trigger.dev](#scheduled-work-without-triggerdev) for the calls a
   scheduler makes, and how to keep the full sync off at first.
5. [Optional services](#optional-services) for Langfuse and email.
6. [The docs image](#the-docs-image) for the site at `/docs`, which holds the legal pages.

## The image

`.github/workflows/release-image.yml` publishes three images when you push a tag of the form
`v1.2.3`: the web app, the schema step that runs before it ([The schema](#the-schema)), and the
docs site ([The docs image](#the-docs-image)).

- The paths are `ghcr.io/<owner>/<repository>-web`, `-migrate` and `-docs`, lower-cased from
  `github.repository`. For `jrmatherly/Assay` they are `ghcr.io/jrmatherly/assay-web`,
  `ghcr.io/jrmatherly/assay-migrate` and `ghcr.io/jrmatherly/assay-docs`.
- Each release gives each image two tags: the version without the `v` (`1.2.3`) and the full
  commit SHA. There is no `latest` tag. The run's summary prints `<path>:<version>@<digest>` for
  each, the references to pin.
- An ordinary push publishes nothing. `.github/scripts/check-release.sh` also rejects `v1.2`,
  `v1.2.3-rc1` and a manual run that starts from a branch, whatever the branch is called: it
  checks that the ref is a tag, because a branch named `v1.2.3` has the same short name.
- A release needs CI to have passed on the tagged commit. The same script asks GitHub for a
  successful `ci.yml` run that a push started for that commit, and publishes nothing without one.
  CI runs on the last commit of a push and not at all on a docs-only push, so tag the last commit
  CI ran on (`git tag -a v1.2.3 <sha>`), not a docs commit after it. When the check refuses a tag,
  nothing was published under it:
  - CI is still running: wait for it to pass, then re-run the release workflow.
  - The tag is on a commit CI never ran on: tag the last commit CI ran on as the next version.
    A repository ruleset stops a release tag being moved or deleted, so reusing the same version
    means disabling it first: `gh api -X PUT repos/<owner>/<repo>/rulesets/<id> -f
    enforcement=disabled`, `git push origin :refs/tags/v1.2.3`, the same call with
    `enforcement=active`, then tag again. `gh api repos/<owner>/<repo>/rulesets` lists the ids.
  - CI failed: fix it in a new commit and release that as the next version.
  - "Could not ask GitHub": the lookup itself failed. Re-run the release workflow.
- Both checks live in the tagged commit: a run takes the workflow and the script from the ref it
  starts on. A tag on a commit older than these checks is released without them.
- The platform is `linux/amd64` only. Each image carries BuildKit provenance and an SBOM.
- The web and schema images come from `.deploy/web/Dockerfile`: the web image is its `runner`
  target and the schema image its `migrate` target. The docs image comes from
  `.deploy/docs/Dockerfile`.

Measured on 2026-12-03 from local arm64 builds: the `runner` image is 388 MB and the `migrate` image
is 548 MB. The `v0.1.0` release built both for amd64. Both published images were pulled by digest
on 2026-12-03 and run under emulation on an arm64 Mac against a throwaway Postgres 18. Only boot,
health and the schema push were exercised. Not verified: either image on an amd64 host.

GHCR created both packages public and linked to the repository, so a cluster pulls them without a
pull secret (checked on `v0.1.0` with an anonymous manifest request). A package created under a
private repository may differ: check with `gh api user/packages/container/<name> --jq .visibility`.

## Build-time settings

Next.js compiles every `NEXT_PUBLIC_*` value into the browser bundle at `next build`. One image
therefore serves one deployment's hostnames. `release-image.yml` reads the values from repository
variables, and from one secret:

| Build argument | Source in the repository settings | Unset means |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | variable `NEXT_PUBLIC_APP_URL`, required | The workflow fails before it builds |
| `NEXT_PUBLIC_APP_NAME` | variable `NEXT_PUBLIC_APP_NAME` | `Hust` |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | variables of the same names | No Supabase client in the browser |
| `NEXT_PUBLIC_SENTRY_DSN` | variable of the same name | Sentry has no DSN |
| `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST` | variables of the same names | No PostHog key |
| `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED` | variable of the same name | Payments are off. Only the exact value `true` turns them on |
| `GIT_SHA`, `SOURCE_URL` | the commit and the repository URL of the run | |

The app sends `/pricing`, `/privacy`, `/terms`, `/about` and `/contact` to the docs site on the same
host, `/docs/<page>/`, which [the docs image](#the-docs-image) serves.

`NEXT_PUBLIC_SUPABASE_URL` is compiled into the browser bundle. The browser connects to the URL of
the build. If you set the variable only at run time, the server and the security policy follow the
new value, and the browser does not.

The code also reads `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY` and
`NEXT_PUBLIC_APP_VERSION`. The Dockerfile declares none of them as a build argument, so the published image is built without
them. Not verified: what each feature does in the browser without its value.

### Payments off

An image built with `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED` unset sells nothing, and every signed-in
user who is not a guest gets the Pro tier: no daily message, search or cover-letter cap, the paid
models with Claude Opus 5.5 as the default, job alerts, interview prep and the application agent.
Guests keep the free limits and cannot create alerts. No credits are metered, and
`GET /api/user/credits` writes no monthly grant. Keep the repository variable unset for this
behaviour. The value is compiled in when the image is built.

One path does not follow the rule. The on-demand batch evaluation
(`/api/cron/batch-evaluate`) hands the stored subscription status to the model router, so a user
with no subscription is evaluated on Claude Sonnet 5.5, the free default, not on Opus.

Assay then has no AI spending cap of its own. What bounds spend:

- who can sign in, which the deployment's sign-in settings decide;
- the chat route's limit of 30 requests a minute per user;
- whatever limit the AI provider account, or a proxy in front of it, enforces.

An operator who admits more than a few users should set a limit at the provider or the proxy.

## Runtime environment

`apps/web/.env.example` describes every key. The groups below follow that file. Keys marked
**secret** belong in a secret store. This page names keys only.

On boot `apps/web/lib/startup-checks.ts` refuses to start without `DATABASE_URL` and
`BETTER_AUTH_SECRET`. It logs a warning for each other key it checks and starts anyway.

| Group | Keys | Needed |
| --- | --- | --- |
| Database | `DATABASE_URL` (**secret**) | Required. The server does not start without it. TLS is chosen in the URL ([Database TLS](#database-tls)) |
| Database | `NODE_EXTRA_CA_CERTS` | Optional. Path of a CA file, for a Postgres certificate signed by a private CA. Node reads it, not Assay |
| Authentication | `BETTER_AUTH_SECRET` (**secret**) | Required. The server does not start without it. A warning below 32 characters |
| Authentication | `BETTER_AUTH_URL` | Warning when unset: auth callbacks may use the wrong host |
| Pocket ID (OIDC) | `POCKET_ID_ISSUER`, `POCKET_ID_CLIENT_ID`, `POCKET_ID_CLIENT_SECRET` (**secret**) | Optional. Pocket ID sign-in is on only when all three are set. Warning in production when the issuer is not an `https` URL. See [Sign-in](#sign-in) |
| Pocket ID roles | `POCKET_ID_ADMIN_GROUPS`, `POCKET_ID_RECRUITER_GROUPS`, `POCKET_ID_SESSION_MAX_HOURS` | Optional. Comma-separated Pocket ID group names that make a user admin or recruiter, and the session cap in hours (default `24`). Both group keys unset means roles do not come from Pocket ID. Warnings when set without Pocket ID, with no admin group, or with an invalid cap. See [Roles from Pocket ID groups](#roles-from-pocket-id-groups) |
| Sign-in switches | `AUTH_EMAIL_PASSWORD_ENABLED`, `AUTH_GUEST_ENABLED` | Optional. Only the value `false` turns one off. Warning in production for a value that is neither `true` nor `false`, and when email and password is off with no provider configured. See [Sign-in](#sign-in) |
| LinkedIn OAuth | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` (**secret**) | Warning when unset, unless Pocket ID is configured: LinkedIn sign-in does not work |
| GitHub, Google, Facebook and Twitter OAuth | `GITHUB_CLIENT_ID`, `GOOGLE_CLIENT_ID`, `FACEBOOK_CLIENT_ID`, `TWITTER_CLIENT_ID`, and the matching `*_CLIENT_SECRET` (**secret**) | Optional. Each provider with both values set is a sign-in method, and anyone with an account there can create a user. See [Sign-in](#sign-in) |
| AI | `OPENROUTER_API_KEY` (**secret**), `ANTHROPIC_API_KEY` (**secret**) | Warning when neither is set: chat cannot answer. When the OpenRouter key is set, the platform models use it. See [AI provider](#ai-provider) |
| AI | `ANTHROPIC_BASE_URL` | Optional. The Anthropic client library reads it, not Assay. It must end in `/v1` |
| AI | `OPENAI_API_KEY` (**secret**), `GOOGLE_GENERATIVE_AI_API_KEY` (**secret**) | Optional |
| BYOK encryption | `BYOK_ENCRYPTION_KEY` (**secret**) | Optional. Needed to store users' own API keys and to connect a mailbox in the Inbox, whose password or Gmail token is stored encrypted with it (without it, connect answers "missing encryption key"). Any random string of 32 or more characters (`openssl rand -hex 32`). Never change it once set: secrets stored under the old key can no longer be read, and those mailboxes stop with a reconnect message |
| Langfuse | `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` (**secret**), `LANGFUSE_BASE_URL`, `LANGFUSE_PROMPTS_ENABLED`, `OTEL_METRICS_EXPORTER`, `OTEL_LOGS_EXPORTER` | Optional. See [Optional services](#optional-services) |
| Ever Jobs API | `EVER_JOBS_API_URL` | Warning when unset. There is no default host: the job sync fails at once |
| Ever Jobs API | `EVER_JOBS_API_KEY` (**secret**), `EVER_JOBS_REQUEST_SIGNALS`, `EVER_JOBS_FETCH_TIMEOUT_MS`, `EVER_JOBS_STREAM_TIMEOUT_MS` | Optional |
| Job corpus sync | `JOBS_SYNC_FULL_ENABLED`, `JOBS_SYNC_FULL_RESULTS_PER_SOURCE`, `JOBS_SYNC_FULL_SITE_CATEGORIES`, `JOBS_SYNC_KEYWORD_RESULTS_PER_SOURCE`, `JOBS_SYNC_KEYWORD_SITE_CATEGORIES`, `JOBS_SYNC_GEOCODE_MAX_CALLS`, `JOBS_SYNC_KEYWORD_GEOCODE_MAX_CALLS`, `JOBS_SYNC_OPEN_GRACE_MS`, `JOBS_SYNC_COUNTRIES`, `JOBS_SYNC_COUNTRIES_MODE` | Optional |
| Stripe | `STRIPE_SECRET_KEY` (**secret**), `STRIPE_WEBHOOK_SECRET` (**secret**) | Warning when unset. Payments are off in the image unless it was built with them on |
| Stripe | `STRIPE_MONTHLY_PRICE_ID`, `STRIPE_ANNUAL_PRICE_ID`, `STRIPE_AUTOMATIC_TAX`, `STRIPE_CREDITS_SMALL_PRICE_ID`, `STRIPE_CREDITS_MEDIUM_PRICE_ID`, `STRIPE_CREDITS_LARGE_PRICE_ID` (credit packs; unset, the prices are created on first use) | Optional |
| Scheduled work | `CRON_SECRET` (**secret**) | Required in production: without it every scheduled endpoint answers 503 |
| Scheduled work | `JOBS_CLEANUP_MODE`, `FOLLOW_UP_NUDGES_ENABLED` | Optional. The cleanup only counts, except the inbound mail rule, which deletes in every mode, and the nudges are off by default |
| Trigger.dev | `TRIGGER_SECRET_KEY` (**secret**) | Optional |
| Email | `EMAIL_PROVIDER`, `RESEND_API_KEY` (**secret**), `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` (**secret**), `SMTP_IDEMPOTENCY_HEADER`, `EMAIL_FROM` | Warning when no provider is configured: no email is sent |
| Supabase, server side | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (**secret**) | Optional. Without a URL and the service role key the server has no storage |
| Gmail one-click connect | `GMAIL_INBOX_CLIENT_ID`, `GMAIL_INBOX_CLIENT_SECRET` (**secret**) | Optional, read at run time. With both set the inbox page offers "Connect with Google"; without them only the app-password form. Register `<NEXT_PUBLIC_APP_URL>/api/inbox/oauth/google/callback` as the OAuth redirect URI. The scope is Google-restricted: while the OAuth app is in Testing, each connection expires 7 days after consent. Disconnect revokes the Google grant, so do not reuse the sign-in OAuth client as `GMAIL_INBOX_CLIENT_ID` |
| Rate limits | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` (**secret**), `RATE_LIMIT_REDIS_URL` (**secret**), `RATE_LIMIT_DRIVER`, `RATE_LIMIT_PREFIX` | Optional. In memory per container without them |
| Google Maps, browser | `GOOGLE_MAPS_BROWSER_KEY`, `GOOGLE_MAPS_MAP_ID` | Optional. Read at run time and served to the browser by `/api/config/maps`, so the image holds no key. The key is public by design: restrict it to your site's HTTP referrers and to Maps JavaScript API and Places API (New) (enable both on the key's project; the location filter's suggestions use Places API (New), and without it the filter is plain text). Without the key the map view shows a notice. With the Map ID the map uses advanced markers. Pins need coordinates, which the job sync takes from the bundled GeoNames gazetteer (`packages/triggers/data/`), with no key and no network call |
| Health check | `HEALTH_CHECK_TOKEN` (**secret**) | Optional |
| Client address | `CLIENT_IP_TRUSTED_PROXIES`, `CLIENT_IP_HEADER` | Set one, preferably `CLIENT_IP_TRUSTED_PROXIES`. The server does not start when a trusted-proxy entry is not an IP address or CIDR range, or when the header is not a valid header name. Warning in production when neither is set (rate limits key on the first `X-Forwarded-For` entry, which any client can forge) and when both are. See [Client address](#client-address) |

The startup check also warns when `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` or `NEXT_PUBLIC_APP_URL` is missing from the container's
environment. It reads the run-time environment, not the build. An image built with those values
still logs the warnings unless the container sets them too.

`TRIGGER_PROJECT_REF` is not a key of the container. Only the Trigger.dev CLI reads it
([Optional services](#optional-services)).

`DEFAULT_AI_MODEL` is in `.env.example` and nothing that runs reads it. Only
`apps/web/lib/env.ts` names it, and no code imports that file.

### Database TLS

The driver is postgres-js. Measured on the `v0.1.0` images on 2026-12-03:

- `sslmode` in `DATABASE_URL` decides. The `PGSSLMODE` variable is ignored.
- A URL with no `sslmode` connects in clear text. `sslmode=require` encrypts and does not verify
  the certificate.
- `sslmode=verify-full` with `NODE_EXTRA_CA_CERTS` pointing at the CA file works on the web image
  and on the `migrate` image. Without the CA file both fail verification.
- Not verified: a certificate whose name does not match the URL host, a file with several
  certificates, and CA rotation.

### Client address

The public rate limits and better-auth key on the client address
(`docs/internal/RATE_LIMITING.md` has how it is chosen). Two settings tell the app where to find
it. Set one.

`CLIENT_IP_TRUSTED_PROXIES` (recommended) lists the IP addresses or CIDR ranges of your own
proxies, for example `10.42.0.0/16` for a cluster's pod range. The app takes the rightmost
`X-Forwarded-For` entry outside them. Use it when every proxy in front of the app appends the
peer it saw to `X-Forwarded-For`, on every path in. Check that on your proxies: not verified here.
List only ranges that hold nothing but your proxies: a client inside a trusted range is skipped,
and the address becomes whatever it put to the left. A whole pod range trusts every workload in
the cluster, not only the proxies: any pod that calls the app can pick its own bucket. Narrow it to
the proxy pods' addresses where they are stable. An entry that is not an address or range stops
the server.

Switching from `CLIENT_IP_HEADER` takes two steps, because a wrong assumption about a proxy puts
every client in one bucket. `select created_at, ip_address from sessions order by created_at desc`
shows the address each new session resolved to; a guest sign-in is enough to make one.

1. Set `CLIENT_IP_TRUSTED_PROXIES` and keep the header. Sign in through a path that does not set
   the header: the session must show the client's own address.
2. Unset `CLIENT_IP_HEADER` and sign in through the path that sets it: again the client's own
   address. Empty, or a proxy or node address, means a proxy there does not append as assumed: put
   the header back.

`CLIENT_IP_HEADER` names a request header that holds the client address, for example
`cf-connecting-ip`. Assay does not check which peer sent the header, so the deployment must hold
all three:

- A proxy the operator controls sets the header and overwrites any value the client sent.
- Nothing between that proxy and the app removes or rewrites the header.
- Any path that reaches the app without that proxy (an inner gateway, a node port, another
  ingress) strips a client-supplied copy. Otherwise a client on that path picks its own bucket.

The last point is why `CLIENT_IP_TRUSTED_PROXIES` is preferred. Cloudflare overwrites
`cf-connecting-ip`, but a client on a LAN path that skips Cloudflare sends its own, and a gateway
rarely strips it. Such a path also lacks the header altogether when the client sends none, and
better-auth then puts all those requests in one shared bucket. With both set the header is read
first, so it keeps that weakness, and production logs a warning.

With neither set the limits key on the first `X-Forwarded-For` entry, as upstream does.

Without `CLIENT_IP_TRUSTED_PROXIES`, a header value that is not exactly one IP address counts as
absent, and the request is keyed on the rightmost `X-Forwarded-For` entry. Not verified here: the
headers as they arrive behind a real proxy. `RATE_LIMITING.md` records what another session
reported from one deployment.

### Sign-in

Out of the box an image offers email and password, guest sessions at `/try`, and each social
provider whose credentials are set. To offer one identity provider only, set all of these:

| Setting | Value | Effect |
| --- | --- | --- |
| `BETTER_AUTH_URL` | the public URL of the app | The callback URLs start with it |
| `POCKET_ID_ISSUER` | the Pocket ID base URL, for example `https://id.example.com` | Discovery is read from `<issuer>/.well-known/openid-configuration` |
| `POCKET_ID_CLIENT_ID`, `POCKET_ID_CLIENT_SECRET` | the OIDC client's values | With the issuer, they turn Pocket ID sign-in on |
| `AUTH_EMAIL_PASSWORD_ENABLED` | `false` | Email sign-up and sign-in answer 400. `/request-password-reset`, `/reset-password` and `/change-password` under `/api/auth` answer 404 |
| `AUTH_GUEST_ENABLED` | `false` | `/api/auth/sign-in/anonymous` answers 404 and `/try` goes to the login page |
| the five social providers' credentials | unset | No other sign-in method exists |

In Pocket ID:

- Register the callback URL `<BETTER_AUTH_URL>/api/auth/callback/pocket-id`. The client has a
  secret, and Assay sends PKCE with S256 and asks for the scopes `openid`, `profile` and `email`,
  plus `groups` when role groups are set ([Roles from Pocket ID groups](#roles-from-pocket-id-groups)).
- Keep sign-up closed, and keep users unable to change their own email. Assay treats every Pocket
  ID user as having a verified email, whatever `email_verified` claim arrives, and links a Pocket
  ID sign-in to an existing account with the same email. With either setting opened, anyone could
  claim an address and be signed in to the account that owns it.
- Who may use Assay is decided there, through the groups allowed on the OIDC client. With role
  groups set, Assay also reads each user's role from their groups.

What the code does with these settings:

- The other social providers are not touched by the two switches. LinkedIn, GitHub, Google,
  Facebook and Twitter each stay a sign-in method while their credentials are set, and anyone
  with an account at one of them can then create an Assay user. Sign-in is through Pocket ID
  only when all five are left unset.
- Only the value `false` turns a switch off. `off`, `0` or `no` leave it on, and the server logs a
  warning in production for any value that is neither `true` nor `false`.
- With email and password off, `POST /api/auth/send-verification-email` and
  `GET /api/auth/reset-password/<token>` still answer. Neither can create or change a credential.
- With guests off, a guest who already exists keeps working, and their work still moves to the
  account they sign up with.
- An existing account links on a Pocket ID sign-in only when its own email is verified. An
  email-and-password account whose email was never verified is refused with
  `account_not_linked`. A deployment that starts with an empty database has no such account.
- The discovery document must name an issuer and a key set. Without them the provider is off,
  because ID tokens could not be verified. The server logs a warning in production when the
  issuer is not an `https` URL.
- Sign-out ends the Assay session and leaves the Pocket ID session alone.
- The server logs a warning when email and password is off and no provider is configured, since
  nobody can then sign in.
- Not verified: a sign-in round trip against a Pocket ID instance. Whether Pocket ID returns the
  nonce in the ID token, and what it answers for a user outside the allowed group, are unknown
  until one is run.

#### Roles from Pocket ID groups

An Assay user's role is `user`, `recruiter` or `admin`. With `POCKET_ID_ADMIN_GROUPS` or
`POCKET_ID_RECRUITER_GROUPS` set, a Pocket ID user's role comes from their Pocket ID groups:

| Setting | Value | Effect |
| --- | --- | --- |
| `POCKET_ID_ADMIN_GROUPS` | group names, comma-separated, for example `assay_admins` | A member of any of them is `admin` |
| `POCKET_ID_RECRUITER_GROUPS` | group names, for example `assay_recruiters` | A member of any of them who is not an admin is `recruiter` |
| `POCKET_ID_SESSION_MAX_HOURS` | hours, default `24` | A Pocket ID user's session ends this long after sign-in |

- Assay asks for the `groups` scope, and Pocket ID puts the user's group names in the ID token.
  Names match exactly. Every Pocket ID sign-in sets the role again: admin first, then recruiter,
  else `user`.
- A user in no matching group becomes `user`, including after a group is renamed in Pocket ID and
  the setting is not. A missing `groups` claim (the scope not granted, or the value not a list)
  leaves the role as it was and logs a warning without the email.
- The session ends `POCKET_ID_SESSION_MAX_HOURS` after sign-in and a refresh does not extend it,
  so a user removed from a group loses the role within that time. Guests and users without a
  Pocket ID account keep the usual 7-day sessions. When the setting is first turned on, every
  Pocket ID session older than the cap ends at its next refresh, and those users sign in again.
- The role holds only while the user signs in through Pocket ID. Any other new session drops it
  to `user`: another sign-in method, `/change-password` with revoke-other-sessions, the automatic
  sign-in after `/verify-email`. Unlinking Pocket ID drops it too. A token refresh and an ID token
  sent to `/sign-in/social` or `/link-social` never set a role, because the stored or sent token
  can carry groups the user has since left. Nor does a callback whose token response has no ID
  token, unless the stored one has not yet expired.
- A user can replay their own unexpired Pocket ID ID token to `/sign-in/social`. That gives one
  more capped session with role `user`.
- A user who links Pocket ID from a session started another way gets the role from their groups.
  That session is capped only at its next refresh, up to a day later, so a cap under 24 hours is
  not enforced on it until then.
- The admin page can only set a Pocket ID user's role to `user`; any other role answers 409. That
  takes effect on their next request, so an admin can revoke access at once. Remove them from the
  group in Pocket ID first: until then, signing out and back in through Pocket ID gives the role back.
  Users without a Pocket ID account keep the roles set there.
- The server logs a warning when the groups are set without Pocket ID (users with a Pocket ID
  account are then still capped, dropped to `user` and held to `user` by the admin page, so unset both
  keys when turning Pocket ID off), when no admin group is set
  (no Pocket ID user can then be an admin, and the admin page cannot grant it either), and when the cap
  is not a number over 0 and at most 168 (it then uses 24).

Turn it on in this order, or an admin loses the role at their next sign-in:

1. In Pocket ID, put every current Assay admin and recruiter who signs in through Pocket ID in the
   matching group (`select id, role from users where role <> 'user'` lists them).
2. Set the settings and redeploy.
3. Each user signs out and back in, accepting the `groups` consent if Pocket ID asks.

### AI provider

- When `OPENROUTER_API_KEY` is set, every platform model is called through OpenRouter, whether or
  not `ANTHROPIC_API_KEY` is set. Leave it unset to call Anthropic directly.
- With it unset, the model ids Assay sends are `claude-sonnet-5-5`, `claude-opus-5-5` and
  `claude-haiku-5-5`. The CV parser always calls Anthropic directly, on `claude-haiku-5-5`.
- `ANTHROPIC_BASE_URL` points those calls at another endpoint, such as a proxy. The value must end
  in `/v1`. A call is then `POST <base>/messages` with the key in `x-api-key` and
  `anthropic-version: 2023-06-01` (measured with the installed `@ai-sdk/anthropic` against a
  local listener).
- Set `ANTHROPIC_API_KEY` and `ANTHROPIC_BASE_URL` in the environment the process starts with.
- Not verified: a chat with tool calls and a CV parse on Haiku 5.5 through such an endpoint.
- With `OPENROUTER_API_KEY` set, a platform model call that OpenRouter refuses for credits (HTTP
  402, or 403 "Key limit exceeded") is answered by the free router `openrouter/free` for the next
  5 minutes, and the chat shows a note that a free backup model answered. A user's own key is
  never switched. There is no setting to turn this off.
- That fallback asks OpenRouter only for providers that do not collect prompts
  (`data_collection: "deny"`, with `require_parameters: true`), and it never receives inbox tool
  results. The assistant's own earlier words about an email can still reach it. As a second
  layer, turn off training for free models in the OpenRouter account's privacy settings.
- Not verified since 2026-10-05: that free providers under `data_collection: "deny"` still answer
  chats with tool calls. `zdr: true` (zero data retention) is not sent; whether any free endpoint
  remains under it is not measured.

## Running the container

- The server listens on port 3000 on all interfaces (`PORT=3000`, `HOSTNAME=0.0.0.0`).
- The process runs as `1001:1001`, the user `nextjs` in the group `nodejs`.
- Sizing, as a starting point: upstream ran 2 replicas with requests of 150m CPU and 320Mi memory,
  a 1Gi memory limit and no CPU limit, rolling one new pod in before an old one stops. Not
  measured by this fork. With more than one replica the rate limits count per container unless
  Redis is configured ([Optional services](#optional-services)).
- Health is `GET /api/health`. It answers 200 when the database answers and the two required keys
  are set, and 503 otherwise. `GET` is rate limited to 20 requests a minute for each client address.
  `HEAD /api/health` runs the same checks without a rate limit and without a body, so use `HEAD`
  for a probe that fires often. A `GET` that sends `HEALTH_CHECK_TOKEN` in the `x-health-token`
  header also gets the result of each check and the memory use.
- A Kubernetes `httpGet` probe always sends `GET`, so it is rate limited. Use an `exec` probe that
  sends `HEAD`. The image has `node` and no `curl`, and BusyBox `wget --spider` sends `GET`.
  Measured on the `v0.1.0` image, this command answered 200 for 30 of 30 calls while `GET`
  answered 429:

  ```bash
  node -e "fetch('http://127.0.0.1:3000/api/health',{method:'HEAD'}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
  ```
- With a read-only root filesystem, mount writable volumes at `/tmp` and
  `/app/apps/web/.next/cache`. The job sync writes its marker file to `/tmp`. Measured on the
  `v0.1.0` image with a read-only root, uid 1001 and all capabilities dropped: the server boots
  and answers health with those two mounts, and the `migrate` image applies the schema. The image
  has no `.next/cache` directory, so the mount creates it. Not verified: pages and the job sync
  under a read-only root.
- Next.js exits at once on `SIGTERM`, which kills a job sync in flight. Give the pod a `preStop`
  hook that waits, and a `terminationGracePeriodSeconds` above that wait. While a sync runs, the
  route keeps a file `/tmp/hust-jobs-sync-inflight-<mode>`. The header comment of
  `apps/web/lib/jobs-sync-inflight-marker.ts` has a hook that waits while such a file exists.

## The schema

The schema is managed by `drizzle-kit push`. The migration files under `packages/db/drizzle/` are
stale, so do not run `drizzle-kit migrate`.

Run the `migrate` image of the same release with `DATABASE_URL` set, before the app starts. It
runs `drizzle-kit push` as `1001:1001`, reads no other key, and never seeds. To build it yourself:

```bash
docker build -f .deploy/web/Dockerfile --target migrate -t assay-migrate .
```

**Postgres 16 and 18 are proven.** Measured on 2026-12-03 with drizzle-kit 0.31, on 16.16 and 18.7:

- On an empty database the first run builds 28 tables. Every later run reports no changes and
  exits 0, also after rows are added.
- The opt-in integration tests pass on 18 (35 of 35), and the E2E database in `ci.yml` is
  `postgres:18`.
- On a database created before 2026-12-03, the first run drops six unique constraints and creates
  unique indexes with the same names and columns. It asks nothing, with rows in the tables.
  `docs/upstream-review/deviations.md` has the reason.

A push that would drop or truncate data asks for confirmation. The image has no terminal, so it
exits non-zero after 300 s instead of waiting. Apply such a change by hand, from a terminal.

## The docs image

`ghcr.io/<owner>/<repository>-docs` serves the docs site (`apps/docs`): the user guide, the
self-hosting and API pages, pricing, and the privacy and terms pages. It is static HTML in nginx,
served under `/docs/` on the app's own host. The app redirects `/pricing`, `/privacy`, `/terms`,
`/about` and `/contact` to `/docs/<page>/`, so without this image those paths end in a 404.

### Configuration

The operator's details are compiled into the pages when the image is built, so one image serves one
deployment. `release-image.yml` passes them as build arguments from repository variables:

| Variable | Required | Used for |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | yes | The site's URL and every link to the app. Must be an `https` origin with no path |
| `NEXT_PUBLIC_APP_NAME` | no, default `Assay` | The site title and the app's name in the pages |
| `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED` | no | Which pricing page is built. Only the exact value `true` is on, as in the app |
| `DOCS_OPERATOR_NAME` | yes | Who runs the site, in the legal pages |
| `DOCS_CONTACT_EMAIL` | yes | The contact address. Must contain `@` |
| `DOCS_GOVERNING_LAW` | yes | The governing law in the terms, for example `Georgia, USA` |
| `DOCS_DATA_LOCATION` | yes | Where the database and its backups are kept, in the privacy page |
| `DOCS_DATA_SERVICES` | yes | Comma-separated service ids that receive personal data, each with a sentence in `apps/docs/src/lib/services.ts`. An unknown id fails the build |
| `DOCS_SMTP_PROVIDER` | when `DOCS_DATA_SERVICES` lists `smtp` | The mail provider named in the `smtp` sentence |
| `DOCS_LEGAL_EFFECTIVE_DATE` | yes | The effective date of the privacy and terms pages, `YYYY-MM-DD`. Set it when you adopt the text, and change it only on a material change |
| `SOURCE_URL`, `GIT_SHA` | set by the workflow | The source link (the AGPL source offer), edit links and the image labels |

It also needs the repository secret `DOCS_SCRUB_DENYLIST`: one string per line, matched without
regard to case, that no page may contain (your hostnames, names, addresses). The build passes it as
the BuildKit secret `scrub_denylist`, and `apps/docs/scrub-check.sh` refuses a page that contains a
line of it, a private IP address, a MAC address, an email address or a long token.

`check-release.sh` refuses the tag when a required `DOCS_*` variable is blank or the secret is
unset, before anything is built. It tests blankness only. The docs image is the release's first
build, so a malformed value (an `http://` URL, a bad date, an unknown service id) fails it before
any image is pushed. Fix the variable and re-run the release workflow.

The release builds this image with no layer cache. BuildKit leaves secrets out of the cache key, so
a cached scrub step would pass pages never checked against the current denylist. CI builds the
image with example values on every run that is not docs-only, and pushes nothing.

To build it yourself, from the repository root with full git history:

```bash
docker build -f .deploy/docs/Dockerfile --build-context gitdir=.git \
  --secret id=scrub_denylist,src=private/docs-scrub-denylist.txt \
  --build-arg NEXT_PUBLIC_APP_URL=https://app.example.com ... -t assay-docs .
```

Pass every variable in the table as a `--build-arg`. A shallow clone fails the build, because each
page's "Last updated" date comes from git.

### Routing

Send the path `/docs` and everything under `/docs/` on the app's host to this image's port 8080, and
every other path to the app. In Kubernetes that is a second HTTPRoute on the app's hostname with a
`PathPrefix` match on `/docs`. nginx answers `/docs` with a relative 301 to `/docs/` and anything
outside `/docs` with 404. The docs site's sitemap is `/docs/sitemap-index.xml`, and the app's
`robots.txt` names it.

### Headers

nginx sends the app's security headers (`X-Content-Type-Options`, `X-Frame-Options`,
`Referrer-Policy`, `Permissions-Policy`, HSTS) and its own Content Security Policy, from
`.deploy/docs/security-headers.conf`. The app's proxy never sees `/docs` requests, so it does not
add them. The CSP allows inline scripts, `'wasm-unsafe-eval'` for the search index, and `data:`
fonts. Measured on 2026-12-05 in Chrome: the pages, search and the theme toggle log no violation.
Fingerprinted assets under `/docs/_astro/` are cached for a year; pages revalidate on every visit.

### Running the container

- nginx listens on port 8080 and runs as uid 101 (checked with `docker image inspect` on a local
  build).
- The probe is `GET /healthz`, which answers 200 `ok`. It is outside `/docs`, so no route reaches it
  and only the kubelet asks it.
- Run it with a read-only root filesystem and a writable volume at `/tmp`, where nginx keeps its pid
  and temporary files. Not verified: the image under a read-only root.

## Scheduled work without Trigger.dev

The scheduled work runs inside the web app. A scheduler only has to make these calls. Every call is
a `POST` that sends `Authorization: Bearer <CRON_SECRET>`.

| Work | Path | JSON body | Cron (UTC) | Client timeout |
| --- | --- | --- | --- | --- |
| Keyword job sync | `/api/jobs/sync` | `{"mode":"keywords","deadlineMs":550000}` | `*/15 * * * *` | 570 s |
| Full job sync | `/api/jobs/sync` | `{"mode":"full","deadlineMs":3550000}` | `20 */6 * * *` | 3570 s |
| Cleanup | `/api/cron/cleanup` | none | `0 3 * * *` | 290 s |
| Funnel snapshots | `/api/cron/funnel-snapshots` | none | `0 2 * * *` | 290 s |
| Job alerts, morning | `/api/cron/job-alerts` | `{"frequencies":["daily","twice_daily"]}` | `0 8 * * *` | 290 s |
| Job alerts, evening | `/api/cron/job-alerts` | `{"frequencies":["twice_daily"]}` | `0 18 * * *` | 290 s |
| Job alerts, weekly | `/api/cron/job-alerts` | `{"frequencies":["weekly"]}` | `0 8 * * 1` | 290 s |
| Follow-up nudges | `/api/cron/follow-up-nudges` | none | `0 9 * * *` | 290 s |
| Inbox sync | `/api/inbox/cron-sync` | none | `0 * * * *` | 290 s |
| Search-terms fill | `/api/cron/fill-search-terms` | `{}` | `30 3 * * *` | 290 s |

- The paths come from `packages/triggers/src/cron-endpoints.ts`, the cron expressions from the
  `cron:` values under `packages/triggers/src/`, and the timeouts from `CRON_TIMEOUTS_MS` and the
  two CronJob files below.
- `/api/cron/cleanup-expired-jobs` and `/api/cron/batch-evaluate` have no schedule. They run on
  demand.
- The job sync answers HTTP 200 as soon as its stream starts, so the status code cannot show a
  failed run. Read the last `{"type":"summary",…}` line: a run failed when the line is missing or
  does not say `"ok":true`. `deadlineMs` is 20 s below the client timeout, so the route sends its
  summary before the client gives up.
- The full sync may run less often than every 6 hours, and `JOBS_SYNC_FULL_SITE_CATEGORIES` narrows
  it to some site categories. `CRON_ENDPOINTS.md` says what each costs: sources left out go stale,
  and the interval plus one missed run should stay under the 3-day job-alert window.
- To keep the full sync off at first, set `JOBS_SYNC_FULL_ENABLED=false`. A full call then
  answers `"ok":true` with `skipped` and syncs nothing, so the scheduler entry can exist from the
  start. Unset means `auto`, which runs the full sync once a keyword run has seen the Ever Jobs
  API answer in NDJSON.
  With keyword runs only, a live job that no keyword run returns for 14 days shows "Not seen
  recently" and sorts after the others in Best for me. Nothing is hidden.
- If every value in `JOBS_SYNC_FULL_SITE_CATEGORIES` is unknown, the list is empty and the full
  sync runs against every source. The only sign is a warning in the log.
- The cron expressions are the repo's defaults, in UTC. An alert run uses one instant and no hour
  of the day, so a scheduler may fire the three alert calls in a local time zone. Send the fire
  time as `windowEnd` in the body, and send the same value on a retry (`CRON_ENDPOINTS.md`, "Job
  alerts").
- Keep `JOBS_CLEANUP_MODE` at its default, `dry-run`, until full syncs complete. Delete mode
  assumes the sync keeps refreshing rows, and a posting from a source that no sync reaches is
  deleted once it is 90 days old and unseen for 90 days.
- The other endpoints answer non-2xx when a run failed. A partial failure counts. The follow-up nudge run
  answers 200 with `skipped` unless `FOLLOW_UP_NUDGES_ENABLED` is on.
- The inbox sync is the exception. `/api/inbox/cron-sync` answers 200 with a `failed` count of
  the mailboxes that could not be read, and non-2xx only when the run itself threw. A scheduler
  that should notice failed mailboxes reads the count.
- The inbox sync reads headers first and stores job mail only. It downloads a message only when
  the sender passes the sender check, and stores it only when the classifier (Claude Haiku 5.5)
  labels it as job mail. It skips, without classifying or storing, new mail the server received
  more than 180 days ago.
  - With neither `ANTHROPIC_API_KEY` nor `OPENROUTER_API_KEY` set, it stores the mail that passes
    the sender check without a label.
  - With a key set and the call failing (an outage, a timeout, any other 4xx or 5xx), the sync stops at
    the first unlabelled message and retries it on the next run. It never stores that mail
    unlabelled, and a failed call never counts toward a skip.
  - Two answers count instead: a reply that can't be read, and a 400 from an AI proxy whose error
    message starts with `claude refusal` (a CLIProxyAPI deployment's safety refusal). After 3 runs
    whose walk stopped on the same message for one of these, the sync skips that message without
    storing it and logs its UID. A failed call in between neither counts nor resets the count.
  - The body sent to the model is cut at 4,000 characters, and an emoji the cut splits is repaired
    (`toWellFormed()`).
- The inbox refuses port 25: a mail server is reached on 993 or 143 for IMAP and on 465, 587 or
  2525 for SMTP. Guests cannot connect a mailbox.
- Inbound mail is deleted by `/api/cron/cleanup` 180 days after the mail server received it, unless
  its application is still open. This rule runs whatever `JOBS_CLEANUP_MODE` says, so a deployment
  that never schedules the cleanup keeps mail forever. Replies sent from the app are kept until the
  user disconnects.
- After upgrading from a release before the job-mail sync, run `/api/cron/inbox-prune` once by
  hand. It has no schedule. Send `{"mode":"dry-run"}` and read the counts, then `{"mode":"delete"}`,
  each time with `"cursor": <result.cursor>` until `done` is true. When `errored` is above 0, rows
  were skipped on a database error: run it again from cursor 0. Rows stored before this release
  have no `reply_to`, so the prune judges them without the Reply-To domain, and a message that
  would pass the sender check only on its Reply-To is deleted in `delete` mode.
- `.deploy/k8s/sync-cronjob.yaml` and `sync-full-cronjob.yaml` are worked examples of the two sync
  calls with those checks. Both use shell expansions such as `${status:-none}`. Flux post-build
  substitution rewrites `${...}`, so a copy for a cluster that uses that substitution must avoid
  the syntax. Not verified here: that statement about Flux comes from its documentation.
- `docs/internal/CRON_ENDPOINTS.md` has the detail for each endpoint: retries, time budgets, and
  what each failure does.

`SCHEDULER=cron` belongs in the Trigger.dev environment, not in the container. Only the task files
under `packages/triggers/src/` read `SCHEDULER`. When it is `cron`, their schedules skip, so that
the tasks and an external scheduler never both run. With no tasks deployed to Trigger.dev, nothing
reads the key and you do not need to set it.

## Optional services

**Supabase, hosted or self-hosted.** The server uses `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` at run time. Without `SUPABASE_URL` it falls back to the run-time value
of `NEXT_PUBLIC_SUPABASE_URL`. The browser uses `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_ANON_KEY` from the build.

- The security policy always allows `*.supabase.co`. For any other host it adds the origin of the
  run-time `NEXT_PUBLIC_SUPABASE_URL` and its websocket pair to `connect-src`. Set the same value
  in the build and in the container, or the browser's URL and the policy disagree.
- A value that is not a clean `http` or `https` URL adds nothing to the policy.
- An `http://` origin works only outside production. In production the policy sends
  `upgrade-insecure-requests`.

**Trigger.dev, hosted or self-hosted.** `.github/workflows/trigger-deploy.yml` deploys the tasks.
It runs only when you start it by hand.

| Repository setting | Kind | Purpose |
| --- | --- | --- |
| `TRIGGER_PROJECT_REF` | variable, required | The project ref (`proj_...`). The workflow fails without it |
| `TRIGGER_ACCESS_TOKEN` | secret | The CLI's access token |
| `TRIGGER_API_URL` | variable | The URL of a self-hosted instance. Unset means Trigger.dev Cloud |
| `TRIGGER_REGISTRY`, `TRIGGER_REGISTRY_USERNAME` | variables | The registry of a self-hosted instance. The workflow logs in only when `TRIGGER_REGISTRY` is set |
| `TRIGGER_REGISTRY_PASSWORD` | secret | The password for that registry |

- A self-hosted instance builds the task image on the runner and pushes it to the instance's
  registry, so the runner needs that login.
- The workflow passes `TRIGGER_API_URL` to the CLI as `--api-url` only. It never exports an
  environment variable of that name, because the CLI reads that name from the environment first and
  an empty value would replace the Cloud default.
- The CLI version is pinned to the `@trigger.dev/sdk` version in `packages/triggers/package.json`
  (4.8.10), which is an exact version with no range. The guard test fails when the two differ or
  when the SDK is given as a range.
- The tasks call the app over HTTP. The Trigger.dev environment needs `CRON_SECRET`, with the same
  value as the container, and `NEXT_PUBLIC_APP_URL`, the URL at which the tasks reach the app.
  Never give it `DATABASE_URL`.
- Not verified: the workflow has never run, against Cloud or against a self-hosted instance.

**Redis for rate limits.** Without Redis each container counts in memory.
`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` share the search and cover-letter caps
through Upstash. `RATE_LIMIT_REDIS_URL` shares the daily message cap through any TCP Redis, and
that driver needs the `ioredis` package, which `apps/web/package.json` does not list: add it and
build your own image. `docs/internal/RATE_LIMITING.md` has the steps.

**Langfuse, hosted or self-hosted.** Tracing starts when `LANGFUSE_PUBLIC_KEY` and
`LANGFUSE_SECRET_KEY` are both set. Set `LANGFUSE_BASE_URL` too, because unset means Langfuse
Cloud. Set `OTEL_METRICS_EXPORTER=none` and `OTEL_LOGS_EXPORTER=none`: unset, the OpenTelemetry
SDK starts its default OTLP exporters for metrics and logs, which have nowhere to send.

- Only the AI SDK's spans go to Langfuse (`apps/web/lib/langfuse-span-filter.ts`). Page requests,
  with their URL and query string, do not.
- Chat text, tool calls and tool results are in the traces, unmasked. The profile tool's result
  carries no email.
- A chat turn that reads the inbox arrives without its content: prompts, answers, tool arguments
  and results, and status and exception text are withheld (`apps/web/lib/langfuse-processor.ts`).
  Model, token and timing data stay.
- With `LANGFUSE_PROMPTS_ENABLED=true`, a Langfuse prompt named `orchestrator-system` with the
  label `production` replaces the built-in system prompt of the chat. Unset or any other value,
  the built-in prompt is used and no prompt is fetched; tracing still follows the two keys. When
  on and the fetch fails (no such prompt, Langfuse down), the built-in prompt is used, one warning
  is logged, and no fetch is tried for 5 minutes.
- The Langfuse SDK is major 6. It needs Langfuse Cloud or a self-hosted server at 4.59.0 or later,
  and it sends gzip-compressed exports with hyphenated `x-langfuse-*` headers. Major 4 sent header
  names with underscores, which a proxy such as Envoy rejects by default.
- A rejected trace export is logged at error level. `OTEL_LOG_LEVEL` changes that level.
- Verified on 2026-12-04 against a self-hosted Langfuse 4.86: one chat with a tool call produced
  one trace with the model, the tool call and token counts, and no page-request span, URL or
  email. The chat's top span arrives with a parent id that names the request span, which is
  not exported. How the Langfuse screen draws that was not looked at.

**Email by Resend or SMTP.** One provider is active. `EMAIL_PROVIDER` chooses it. Unset, Resend is
used when `RESEND_API_KEY` is set, otherwise SMTP when `SMTP_HOST` is set. With SMTP, set
`EMAIL_FROM` to an address your server accepts, and read "With SMTP" in
`docs/internal/CRON_ENDPOINTS.md` before you rely on job alerts.

**Claude on issues and pull requests.** `claude.yml` and `claude-code-review.yml` do nothing until
the secret `CLAUDE_CODE_OAUTH_TOKEN` is set, and the review runs only for pull requests to a branch
named `temp`. Both check out the repository without keeping the token. Not verified: if the
repository becomes private, `claude.yml` can fail to fetch pull request branches until its checkout
keeps credentials.
