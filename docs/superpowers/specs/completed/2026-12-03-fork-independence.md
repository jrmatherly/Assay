# Fork independence: the fork stops depending on upstream's infrastructure

Date: 2026-12-03. Status: implemented on 2026-12-03 (commits `601e41a` to `1bc23f8` on `develop`). Fork-only (not in upstream `ever-co/ever-hust`).

## Goal

This fork still carries upstream's infrastructure in its tree: workflows that publish to upstream's
registry and deploy to upstream's cluster, a default host on a domain that is not ours, upstream's
Trigger.dev project id, and a browser security policy that only allows hosted Supabase. None of it
can work for us, and some of it would run and fail on the first push to a repository of our own.

After this work the fork builds, tests, releases an image and runs against services we choose,
hosted or self-hosted, with nothing in the tree pointing at upstream's accounts. The owner deploys
that image from his own Kubernetes cluster (the `home-cluster` repository), which holds the
manifests.

This spec settles the five rows that sat under "Undecided" in `docs/upstream-review/deviations.md`.

## Current state (verified on 2026-12-03)

- 15 workflows under `.github/workflows/`. Image builds push to `ghcr.io/ever-hust/hust-web` and
  `hust-docs`. Deploys target a DigitalOcean cluster and upstream's self-hosted Trigger.dev at
  `trigger.ever.co`. Every action is pinned by tag, none by commit. No workflow, job or step name
  has an emoji. `ci.yml` has no path filter and runs an upstream composite action
  (`ever-co/ever-gauzy/.github/actions/configure-registry`) in all three jobs.
- A repository created by `git push` runs push-triggered workflows at once. The dev image build
  would run on every push to `develop` and fail.
- `claude-code-review.yml` triggers only on pull requests to a branch named `temp`. Both Claude
  workflows skip their work when the `CLAUDE_CODE_OAUTH_TOKEN` secret is unset.
- `packages/jobs-api/src/index.ts` falls back to `https://api.everjobs.ai` when
  `EVER_JOBS_API_URL` is unset. `everjobs.ai` does not resolve (NXDOMAIN on two public resolvers).
- `trigger.config.ts` hard-codes the project id `proj_kszjwuagydckpktuhxhl`. The app never calls
  the Trigger.dev SDK. Trigger.dev only calls the app's `CRON_SECRET` endpoints, and
  `SCHEDULER=cron` turns the Trigger schedules off so an external scheduler can call them.
- `apps/web/proxy.ts` allows browser connections to `https://*.supabase.co` and
  `wss://*.supabase.co` only. `apps/web/next.config.ts` allows remote images from `*.supabase.co`
  only. The server reads the Supabase URL and keys from the environment.
- `.deploy/web/Dockerfile`: the runtime user is `nextjs` by name and its group is `nogroup`
  (`id` prints `uid=1001(nextjs) gid=65533(nogroup)`). The base image has a tag and no digest.
  The build workflows pass `NEXT_PUBLIC_DOCS_URL` and `NEXT_PUBLIC_MARKETING_URL`, the Dockerfile
  declares neither, and `next.config.ts` then falls back to `https://hust.so`. The local stack runs
  the schema step from the `builder` stage, a 3.05 GB image.
- The migration files are stale. On a fresh Postgres 16, `drizzle-kit migrate` builds 25 tables and
  `drizzle-kit push` builds 28 (it lacks `credit_transactions`, `email_accounts` and
  `email_messages`). The schema is push-managed.
- Tests read these files: `toolchain-versions.test.ts` reads every `.deploy/*/Dockerfile` and every
  workflow, needs at least two Dockerfile Node pins and one literal workflow Node pin, and all pins
  must be the same `x.y.z`. `apps/web/lib/jobs-sync-cronjob.test.ts` reads
  `.deploy/k8s/sync-cronjob.yaml` and `sync-full-cronjob.yaml`. `repo-docs.test.ts` reads
  `AGENTS.md` and `CLAUDE.md`.
- `home-cluster` deploys with Flux, pins images as `tag@sha256`, has no pull secrets (so an image
  must be public), takes secrets from 1Password through External Secrets, runs CloudNativePG with
  Postgres 18, and schedules work with CronJobs that POST to the app. Its nodes are `amd64`. It runs
  neither Supabase nor Trigger.dev. (Read by a review of that repository, not rechecked here.)

## Decisions

### D1. The repository is `jrmatherly/Assay`, and no workflow names it

The owner created `github.com/jrmatherly/Assay` on 2026-12-03: public, empty, not a GitHub fork. It
is this clone's `origin` remote. `upstream` is unchanged (fetch only, dead push URL).

No workflow names the repository or its owner. Workflows derive the image path from
`github.repository`, lower-cased, which gives `ghcr.io/jrmatherly/assay-web`. A later move or rename
of the repository then needs no workflow edit.

Nothing is pushed until this plan has landed. A push of `develop` as it stands would start
upstream's `ci.yml` with its upstream composite action, and the dev image and docs builds, which
push to upstream's registry and fail. The first push is the owner's call. The repository is public,
so it publishes the fork's whole history, including `.claude/` and `docs/upstream-review/`.

### D2. The workflow set

| Workflow | Fate |
| --- | --- |
| `ci.yml` | Kept and reworked (D3). |
| `release-image.yml` | New. Publishes the web image on a version tag (D4). |
| `trigger-deploy.yml` | Rewritten. One manual workflow that deploys the tasks to hosted or self-hosted Trigger.dev (D7). |
| `claude.yml`, `claude-code-review.yml` | Kept and reworked to the house style. The review workflow keeps `branches: [temp]`, so it stays dormant until the owner widens it. |
| `deploy-do-prod.yml`, `deploy-do-stage.yml`, `docs-deploy-do-prod.yml`, `harvest-hust-prod-env.yml`, `trigger-selfhosted-deploy.yml` | Deleted. They act on upstream's cluster, vault and Trigger.dev instance. |
| `docker-build-publish-dev.yml`, `-stage.yml`, `-prod.yml` | Deleted. `release-image.yml` replaces them. |
| `docs-build-publish-dev.yml`, `-stage.yml`, `-prod.yml` | Deleted. See "Deferred". |

`.deploy/k8s/` and `.deploy/docs/` stay untouched. Tests read the two CronJob files and the docs
Dockerfile's Node pin, the cluster's own manifests live in `home-cluster`, and deleting upstream
files only adds port conflicts.

### D3. House style for every kept workflow

The reference is the owner's own workflows in `~/dev/llm-router/.github/workflows/` and
`~/dev/career-ops/.github/workflows/`.

- Every `uses:` is pinned as `owner/action@<40 hex chars> # vX.Y.Z` on the action's latest stable
  release.
- The workflow name, every job name and every step name start with an emoji.
- `permissions: contents: read` at workflow level. A job raises only what it needs.
- Every job has `timeout-minutes`. Every checkout sets `persist-credentials: false`.
- Every workflow has a `concurrency` block with a comment giving the reason. A superseded run is
  cancelled, except on `develop` and `main` and in any workflow that deploys or publishes.
- Jobs run on the runner label the owner's workflows pin. No `vars.RUNNER_*`, no Verdaccio step.
- `ci.yml` keeps the literal `NODE_VERSION: "26.13.1"`, which `toolchain-versions.test.ts` needs.
- A decision a workflow makes (is this change docs-only, did the required jobs pass, is this a
  release tag) lives in a script under `.github/scripts/` that a test runs, not in inline YAML.

Path filters in `ci.yml`:

| Class | Paths | What runs |
| --- | --- | --- |
| Never needs CI | `.serena/**`, `.specify/**`, `.claude/**`, `.remember/**`, `docs/**`, `apps/docs/**`, `README.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `LICENSE`, `NOTICE` | Nothing heavy |
| Everything else | includes `AGENTS.md`, `CLAUDE.md`, `.github/workflows/**`, `.deploy/**`, `turbo.json`, the lockfile | Lint, build, unit tests, E2E |

`AGENTS.md`, `CLAUDE.md`, `.github/workflows/**` and `.deploy/**` look like documentation or
configuration, but tests read them, so they are never filtered. No `**/*.md` wildcard is used,
because it would match the two instruction files.

A push uses `paths-ignore`. A pull request is not filtered at the trigger, because a required check
that never reports blocks the merge. It uses a `changes` job that classifies the diff, heavy jobs
that run only when the change is not docs-only, and one job named `✅ Required checks passed` that
always runs and is the only check a branch rule needs to require. The ignored paths are written
twice in the workflow (the trigger cannot read a variable), and the guard test keeps the two lists
equal. This is the pattern in
`~/dev/career-ops/.github/workflows/test.yml`.

The E2E job's database moves from `postgres:16` to `postgres:18`, the version `home-cluster`
offers.

### D4. The image is published by a version tag

Pushing a tag `v<major>.<minor>.<patch>` builds `.deploy/web/Dockerfile` for `linux/amd64` and
publishes `ghcr.io/jrmatherly/assay-web:<major>.<minor>.<patch>` and `:<git sha>`, with provenance
and an SBOM. An ordinary push publishes nothing. `home-cluster` pins the version tag with its
digest and Renovate proposes each bump.

`NEXT_PUBLIC_*` values are compiled into the browser bundle, so an image serves one deployment's
hostnames. The workflow reads them from repository variables and bakes nothing that belongs to
upstream:

| Build argument | Source | Unset means |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | variable, required | The workflow fails before building |
| `NEXT_PUBLIC_APP_NAME` | variable | `Hust` |
| `NEXT_PUBLIC_DOCS_URL`, `NEXT_PUBLIC_MARKETING_URL` | variables | The app's own fallbacks |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | variables | No Supabase client in the browser (realtime off). Server storage still follows the run-time `SUPABASE_URL` |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | secret `MAPS_BROWSER_KEY` | Map off |
| `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST` | variables | Reporting off |
| `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED` | variable | Off |
| `GIT_SHA` | `github.sha` | |

Upstream's PostHog project key is not carried over.

### D5. The Dockerfile

- The runtime stage runs as `1001:1001`, numeric, with user `nextjs` in group `nodejs`.
- The base image is pinned by digest and keeps the form `FROM node:26.13.1-alpine…`, which the
  toolchain test's pattern still reads.
- The runtime stage starts from the Node image directly, without corepack and `libc6-compat`.
- `NEXT_PUBLIC_DOCS_URL` and `NEXT_PUBLIC_MARKETING_URL` are declared build arguments.
- A `migrate` stage holds only what `packages/db` needs and runs `drizzle-kit push`. It never seeds.
  It uses push, not migrate, because the migration files are stale (see "Current state"). It installs
  with the isolated linker, because the repository's hoisted linker ignores a package filter. It runs
  under a 300 s timeout, because a push that would lose data asks for confirmation and would
  otherwise wait forever without a terminal.
- The image carries OCI labels for its source repository and revision.
- The header comment no longer names upstream's cluster.

The workspace's Docker stack switches its schema step to the `migrate` stage and runs the seed as a
separate step. That file is outside this repository.

### D6. The jobs API host has no default

`EVER_JOBS_API_URL` is the only source of the Ever Jobs host. Unset or blank, the client makes no
request and every call fails at once with
`EVER_JOBS_API_URL is not set. Job sync needs the URL of an Ever Jobs API.` That failure does not
count toward the circuit breaker. The startup check warns once, as it does for a missing email
provider. `apps/web/.env.example` leaves the variable blank with a comment.

The fork syncs from the owner's fork of Ever Jobs. A change to the search contract is reviewed in
both forks (`/Users/jason/dev/washplant/CLAUDE.md`).

### D7. Trigger.dev: hosted or self-hosted, chosen by configuration

- `trigger.config.ts` reads the project id from `TRIGGER_PROJECT_REF` and fails with a clear
  message when it is unset. Only the Trigger.dev CLI loads that file.
- `trigger-deploy.yml` is manual (`workflow_dispatch`). It reads the variable
  `TRIGGER_PROJECT_REF`, the optional variable `TRIGGER_API_URL` (unset means Trigger.dev Cloud, set
  means a self-hosted instance) and the secret `TRIGGER_ACCESS_TOKEN`. The CLI version is pinned to
  the SDK version in `packages/triggers/package.json`. A self-hosted instance builds the task image
  on the runner and pushes it to its own registry, so the workflow logs in to that registry when the
  variable `TRIGGER_REGISTRY` is set (with `TRIGGER_REGISTRY_USERNAME` and the secret
  `TRIGGER_REGISTRY_PASSWORD`).
- With neither, `SCHEDULER=cron` and an external scheduler calling the `CRON_SECRET` endpoints is
  the supported setup. `home-cluster` uses it.

### D8. Supabase: hosted or self-hosted, chosen by configuration

The browser security policy follows `NEXT_PUBLIC_SUPABASE_URL`:

| `NEXT_PUBLIC_SUPABASE_URL` | Added to `connect-src` |
| --- | --- |
| unset, blank or not a clean `http` or `https` URL | nothing |
| `https://abc.supabase.co` | nothing (the `*.supabase.co` entries cover it) |
| `https://sb.example.com` | `https://sb.example.com wss://sb.example.com` |
| `http://127.0.0.1:54321` | `http://127.0.0.1:54321 ws://127.0.0.1:54321` |

The existing `*.supabase.co` entries stay, so hosted Supabase works as it does today. Only the
parsed origin is ever added, never the raw value.

Two limits follow from how Next.js works, and the deployer's guide states both:

- The browser's Supabase URL is compiled in at build time. The policy reads the variable at run
  time, so the two agree only in an image built with the URL. An image built without it has no
  Supabase client in the browser.
- In production the policy adds `upgrade-insecure-requests`, so an `http://` origin works only in
  development.

The remote image allow-list in `next.config.ts` is not changed. It only matters to `next/image`,
which no component uses.

### D9. The fork is named Assay, and the code keeps its names for now

The owner named the fork Assay on 2026-12-03 (the Ever Jobs fork is Trommel). The rename of the code
comes later. Until then the product name "Hust", the `hust.so` defaults and the `@ever-hust/*`
package scope are kept. The rename is done in one step through the upstream-review driver's `fork_paths`
function with a rename table, never piecemeal. Until then nothing is renamed.

`NOTICE` and the README state that the names "Hust" and "Ever Jobs" are Ever Co. trademarks that the
AGPL does not license. A deployment offered to other people must not present itself as the official
service and must offer its source (AGPL section 13). This spec changes neither.

### D10. A guard test keeps upstream's infrastructure out

`apps/web/lib/__tests__/fork-independence.test.ts` reads the tree and fails when a port brings any
of this back:

- `everjobs.ai` in non-test source under `apps/web` or `packages`, in `apps/web/.env.example`, or
  in a workflow.
- `ghcr.io/ever-hust`, `trigger.ever.co`, `ever-co/ever-gauzy`, `do-sfo2-k8s-gauzy`, or a PostHog
  key (`phc_` followed by 20 or more characters) in any workflow or in `.deploy/web/Dockerfile`.
- A literal `proj_…` id in `trigger.config.ts`.
- A `uses:` in any workflow that is not pinned to 40 hex characters.
- A workflow without a top-level `concurrency` or `permissions` block.
- A workflow, job or step `name:` that does not start with an emoji.
- A workflow file other than the five in D2.

It also runs the three scripts under `.github/scripts/` against the inputs in the plan's Review
Focus.

### D11. How the decisions are recorded

`docs/upstream-review/deviations.md` loses its five Undecided rows. What has landed goes in the main
table. A new section, "Decided, not yet landed", holds decisions whose code or infrastructure does
not exist yet: the first push (D1), the deploy from `home-cluster`, and the rename to Assay (D9).
`AGENTS.md` and `CLAUDE.md` stop saying there is no `origin`. The verdicts
are narrow: an upstream change to a deleted workflow is SKIP, and a real fix to a workflow we kept is
ADAPT.

`docs/internal/SELF_HOSTING.md` tells a deployer what the image needs: environment keys, the health
endpoint, writable paths, the shutdown delay, the schema step, and the scheduled calls with their
times.

## Deferred

- **A docs image.** The owner wants one, not built with Docusaurus. The three Docusaurus build
  workflows are removed now because they would run and fail. `apps/docs` and `.deploy/docs/` stay.
  Follow-up: choose the docs tool, then add one workflow in the house style.
- **Widening the Claude review trigger** beyond the `temp` branch.
- **The rename to Assay** (D9).
- **Storage on the owner's cluster.** It offers S3-compatible storage and no Supabase. Running
  self-hosted Supabase there, or adding an S3 storage path to `packages/supabase`, is a separate
  decision. Until then storage features are off on that cluster.
- **`turbo prune` in the Dockerfile.** It would stop a source edit from discarding the dependency
  layer. It is a build-speed change with its own risk to the standalone output.
- **Regenerating the migration files** so `drizzle-kit migrate` matches the schema.
- **The same decisions in the `ever-jobs` fork**, made in a session there. Two reported contract
  mismatches belong with it: the site id `ziprecruiter` here against `zip_recruiter` there
  (confirmed), and `jobType` sent as an array (not confirmed).
- **The cluster side:** manifests, secrets, hostnames, whether the app is public, and single sign-on
  in front of it. That work happens in `home-cluster`.

## Out of scope

- Upstream's `.deploy/k8s/` manifests. They are kept as they are and not used.
- Any change to what the app does for its users.

## Sources

- The repository at `768c338` and later, and the local Docker stack.
- GitHub documentation on workflow triggers, forks and disabling workflows (read 2026-12-03).
- Trigger.dev self-hosting documentation and release v4.9.1 (2026-12-02).
- Supabase self-hosting and pricing documentation (read 2026-12-03).
- `https://www.gnu.org/licenses/agpl-3.0.txt`, sections 0, 2, 5, 7 and 13.
- A read-only review of `~/dev/home-cluster` (2026-12-03).
- Action versions and commits listed with `git ls-remote --tags` (2026-12-03).
