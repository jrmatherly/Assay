# Self-hosting: what the web image needs

_Last updated: 2026-12-03_

This page is for the person who deploys the web image: which image to pull, what is fixed when it
is built, which environment keys the container reads, and which calls a scheduler must make. The
fork is named Assay. The code, the image's defaults and this page still say "Hust", because nothing
is renamed yet.

Every statement here was checked against the code on 2026-12-03. On that day `ci.yml` passed on
GitHub and `release-image.yml` published `v0.1.0`. Nothing has been deployed, and nothing has run
against a Trigger.dev instance. A statement that could not be checked says "Not verified".

## The image

`.github/workflows/release-image.yml` publishes two images when you push a tag of the form `v1.2.3`:
the web app, and the schema step that runs before it ([The schema](#the-schema)).

- The paths are `ghcr.io/<owner>/<repository>-web` and `ghcr.io/<owner>/<repository>-migrate`,
  lower-cased from `github.repository`. For `jrmatherly/Assay` they are
  `ghcr.io/jrmatherly/assay-web` and `ghcr.io/jrmatherly/assay-migrate`.
- Each release gives both images two tags: the version without the `v` (`1.2.3`) and the full
  commit SHA. There is no `latest` tag. The run's summary prints `<path>:<version>@<digest>` for
  each, the references to pin.
- An ordinary push publishes nothing. `.github/scripts/check-release.sh` also rejects `v1.2`,
  `v1.2.3-rc1` and a manual run that starts from a branch.
- The platform is `linux/amd64` only. Each image carries BuildKit provenance and an SBOM.
- Both come from `.deploy/web/Dockerfile`: the web image is its `runner` target and the schema
  image its `migrate` target.

Measured on 2026-12-03 from local arm64 builds: the `runner` image is 388 MB and the `migrate` image
is 548 MB. The `v0.1.0` release built both for amd64. Not verified: neither published amd64 image
has been pulled and run.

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
| `NEXT_PUBLIC_DOCS_URL` | variable `NEXT_PUBLIC_DOCS_URL` | `/docs/api` redirects to `https://docs.hust.so`, upstream's site |
| `NEXT_PUBLIC_MARKETING_URL` | variable `NEXT_PUBLIC_MARKETING_URL` | `/pricing`, `/privacy`, `/terms`, `/about` and `/contact` redirect to `https://hust.so`, upstream's site |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | variables of the same names | No Supabase client in the browser |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | secret `MAPS_BROWSER_KEY` | The map view shows a notice instead of a map |
| `NEXT_PUBLIC_SENTRY_DSN` | variable of the same name | Sentry has no DSN |
| `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST` | variables of the same names | No PostHog key |
| `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED` | variable of the same name | Payments are off. Only the exact value `true` turns them on |
| `GIT_SHA`, `SOURCE_URL` | the commit and the repository URL of the run | |

Set `NEXT_PUBLIC_DOCS_URL` and `NEXT_PUBLIC_MARKETING_URL`, or those six paths send your users to
upstream's sites.

`NEXT_PUBLIC_SUPABASE_URL` is compiled into the browser bundle. The browser connects to the URL of
the build. If you set the variable only at run time, the server and the security policy follow the
new value, and the browser does not.

The code also reads `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`,
`NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID`, `NEXT_PUBLIC_GMAIL_INBOX_ENABLED` and `NEXT_PUBLIC_APP_VERSION`.
The Dockerfile declares none of them as a build argument, so the published image is built without
them. Not verified: what each feature does in the browser without its value.

### Payments off

An image built with `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED` unset sells nothing, and every signed-in
user who is not a guest gets the Pro tier: no daily message, search or cover-letter cap, the paid
models with Claude Opus 5.5 as the default, job alerts, interview prep and the application agent.
Guests keep the free limits and cannot create alerts. No credits are metered.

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
| Database | `DATABASE_URL` (**secret**) | Required. The server does not start without it |
| Authentication | `BETTER_AUTH_SECRET` (**secret**) | Required. The server does not start without it. A warning below 32 characters |
| Authentication | `BETTER_AUTH_URL` | Warning when unset: auth callbacks may use the wrong host |
| LinkedIn OAuth | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` (**secret**) | Warning when unset: LinkedIn sign-in does not work |
| GitHub, Google, Facebook and Twitter OAuth | `GITHUB_CLIENT_ID`, `GOOGLE_CLIENT_ID`, `FACEBOOK_CLIENT_ID`, `TWITTER_CLIENT_ID`, and the matching `*_CLIENT_SECRET` (**secret**) | Optional. Account linking for each provider |
| AI | `OPENROUTER_API_KEY` (**secret**), `ANTHROPIC_API_KEY` (**secret**) | Warning when neither is set: chat cannot answer |
| AI | `DEFAULT_AI_MODEL`, `OPENAI_API_KEY` (**secret**), `GOOGLE_GENERATIVE_AI_API_KEY` (**secret**) | Optional |
| BYOK encryption | `BYOK_ENCRYPTION_KEY` (**secret**) | Optional. Needed to store users' own API keys |
| Langfuse | `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` (**secret**), `LANGFUSE_BASE_URL` | Optional |
| Ever Jobs API | `EVER_JOBS_API_URL` | Warning when unset. There is no default host: the job sync fails at once |
| Ever Jobs API | `EVER_JOBS_API_KEY` (**secret**), `EVER_JOBS_REQUEST_SIGNALS`, `EVER_JOBS_FETCH_TIMEOUT_MS`, `EVER_JOBS_STREAM_TIMEOUT_MS` | Optional |
| Job corpus sync | `JOBS_SYNC_FULL_ENABLED`, `JOBS_SYNC_FULL_RESULTS_PER_SOURCE`, `JOBS_SYNC_FULL_SITE_CATEGORIES`, `JOBS_SYNC_KEYWORD_RESULTS_PER_SOURCE`, `JOBS_SYNC_KEYWORD_SITE_CATEGORIES`, `JOBS_SYNC_GEOCODE_MAX_CALLS`, `JOBS_SYNC_KEYWORD_GEOCODE_MAX_CALLS`, `JOBS_SYNC_OPEN_GRACE_MS` | Optional |
| Stripe | `STRIPE_SECRET_KEY` (**secret**), `STRIPE_WEBHOOK_SECRET` (**secret**) | Warning when unset. Payments are off in the image unless it was built with them on |
| Stripe | `STRIPE_MONTHLY_PRICE_ID`, `STRIPE_ANNUAL_PRICE_ID`, `STRIPE_AUTOMATIC_TAX` | Optional |
| Scheduled work | `CRON_SECRET` (**secret**) | Required in production: without it every scheduled endpoint answers 503 |
| Scheduled work | `JOBS_CLEANUP_MODE`, `FOLLOW_UP_NUDGES_ENABLED` | Optional. The cleanup only counts and the nudges are off by default |
| Trigger.dev | `TRIGGER_SECRET_KEY` (**secret**) | Optional |
| Email | `EMAIL_PROVIDER`, `RESEND_API_KEY` (**secret**), `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` (**secret**), `SMTP_IDEMPOTENCY_HEADER`, `EMAIL_FROM` | Warning when no provider is configured: no email is sent |
| Supabase, server side | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (**secret**) | Optional. Without a URL and the service role key the server has no storage |
| Rate limits | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` (**secret**), `RATE_LIMIT_REDIS_URL` (**secret**), `RATE_LIMIT_DRIVER`, `RATE_LIMIT_PREFIX` | Optional. In memory per container without them |
| Google Maps, server side | `GOOGLE_MAPS_SERVER_KEY` (**secret**) | Optional. Geocoding of synced jobs |
| Health check | `HEALTH_CHECK_TOKEN` (**secret**) | Optional |
| Client address | `CLIENT_IP_HEADER` | The server does not start when the value is not a valid header name. Warning in production when unset: rate limits key on the first `X-Forwarded-For` entry, which any client can forge. See [Client address](#client-address) |

The startup check also warns when `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` or `NEXT_PUBLIC_APP_URL` is missing from the container's
environment. It reads the run-time environment, not the build. An image built with those values
still logs the warnings unless the container sets them too.

`TRIGGER_PROJECT_REF` is not a key of the container. Only the Trigger.dev CLI reads it
([Optional services](#optional-services)).

### Client address

`CLIENT_IP_HEADER` names the request header that holds the client address, for example
`cf-connecting-ip`. The public rate limits and better-auth key on it
(`docs/internal/RATE_LIMITING.md` has how the address is chosen). Assay does not check which peer
sent the header, so the deployment must hold all three:

- A proxy the operator controls sets the header and overwrites any value the client sent.
- Nothing between that proxy and the app removes or rewrites the header.
- Any path that reaches the app without that proxy (an inner gateway, a node port, another
  ingress) strips a client-supplied copy. Otherwise a client on that path picks its own bucket.

Leave it unset when no such proxy sits in front. The limits then key on the first
`X-Forwarded-For` entry, as upstream does.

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
- With a read-only root filesystem, mount writable volumes at `/tmp` and
  `/app/apps/web/.next/cache`. The job sync writes its marker file to `/tmp`. Not verified: the
  image has not been run with a read-only root filesystem, and the cache path is where Next.js
  keeps its cache, not a path this code names.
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
- The other endpoints answer non-2xx when a run failed. A partial failure counts. The follow-up nudge run
  answers 200 with `skipped` unless `FOLLOW_UP_NUDGES_ENABLED` is on.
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
  (4.4.6). The guard test fails when the two differ.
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
- A Langfuse prompt named `orchestrator-system` with the label `production` replaces the built-in
  system prompt of the chat. Without one the built-in prompt is used.
- Not verified: a trace arriving in a Langfuse instance, and how Langfuse shows an AI span whose
  parent request span was dropped.

**Email by Resend or SMTP.** One provider is active. `EMAIL_PROVIDER` chooses it. Unset, Resend is
used when `RESEND_API_KEY` is set, otherwise SMTP when `SMTP_HOST` is set. With SMTP, set
`EMAIL_FROM` to an address your server accepts, and read "With SMTP" in
`docs/internal/CRON_ENDPOINTS.md` before you rely on job alerts.

**Claude on issues and pull requests.** `claude.yml` and `claude-code-review.yml` do nothing until
the secret `CLAUDE_CODE_OAUTH_TOKEN` is set, and the review runs only for pull requests to a branch
named `temp`. Both check out the repository without keeping the token. Not verified: if the
repository becomes private, `claude.yml` can fail to fetch pull request branches until its checkout
keeps credentials.
