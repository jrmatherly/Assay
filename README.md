# Assay

An AI job search app. The main screen is split: a chat on the left, and a jobs canvas on the right that the chat's tool results update. It evaluates jobs against your profile, drafts applications for your approval, and tracks them.

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![CI](https://github.com/jrmatherly/Assay/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/jrmatherly/Assay/actions/workflows/ci.yml)

## A fork of Ever Hust

Assay is a fork of [`ever-co/ever-hust`](https://github.com/ever-co/ever-hust) (Ever Hust), started on 2026-12-03. It is maintained on its own and ports upstream changes one commit at a time; it never merges upstream. What differs from upstream on purpose, and why, is listed in [`docs/upstream-review/deviations.md`](docs/upstream-review/deviations.md).

What users see says Assay. The code has not been renamed yet, so you will still meet upstream's names:

- packages are `@ever-hust/*`, and the root package is `ever-hust`;
- the environment variables for the jobs backend are `EVER_JOBS_API_URL` and `EVER_JOBS_API_KEY`;
- stored and wire identifiers keep `hust` (model keys `hust:*`, `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED`, Stripe lookup keys).

This is deliberate. Renaming them now would make every upstream port harder.

## Where the jobs come from: Trommel

Assay does not scrape job sites itself. Its scheduled sync fetches jobs from [Trommel](https://github.com/jrmatherly/Trommel), a job scraping API that is a fork of Ever Jobs, and stores them in Assay's own database. `packages/jobs-api` is the client: it calls Trommel's `POST /api/jobs/search` (paginated JSON or an NDJSON stream) with the key in the `x-api-key` header. Only the sync (`POST /api/jobs/sync`) calls it, never the chat or the pages. The client also has a method for `POST /api/jobs/analyze`, which nothing calls today.

`EVER_JOBS_API_URL` has no default. Unset, every call to the jobs backend fails at once and the startup check logs a warning. A change to the request or response shape on either side needs the other repository checked.

## Stack

| Layer | Technology |
| --- | --- |
| App | Next.js 16.4 (App Router, React 19, Turbopack), Tailwind CSS 4.1, ShadCN UI |
| Monorepo | Turborepo with pnpm 10 workspaces |
| Auth | BetterAuth v1: LinkedIn and other social providers, Pocket ID (OIDC), email and password, guests |
| Database | PostgreSQL (Supabase) with Drizzle ORM |
| AI | Vercel AI SDK v6 with Claude models, direct Anthropic or through OpenRouter; users can bring their own Anthropic, OpenAI, Google or OpenRouter key |
| Observability | Langfuse (prompts and AI traces), Sentry, PostHog, OpenTelemetry; all optional |
| Payments | Stripe subscriptions; off unless `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED=true` |
| Email | React Email, sent through Resend or SMTP |
| Scheduled work | Trigger.dev v4, or any scheduler calling the cron routes |
| State | Zustand (client), TanStack Query (server state) |
| Tests | Jest with ts-jest, Playwright for E2E |
| Docs site | Astro and Nimbus in `apps/docs`, served at `/docs` |

## Layout

```
apps/web/            Next.js app (the product)
apps/docs/           Docs site, its own pnpm workspace, served at /docs
packages/ai/         Orchestrator, tools, model router, prompts
packages/auth/       BetterAuth config and sign-in providers
packages/cv-parser/  CV parsing
packages/db/         Drizzle schemas and database client
packages/email/      Email templates and the Resend or SMTP sender
packages/jobs-api/   Client for the Trommel API
packages/plugin/     Plugin contract; providers live in packages/plugins/
packages/rate-limit/ Rate limiter (in-memory, Redis or Upstash)
packages/stripe/     Checkout, portal, webhooks, plans
packages/supabase/   Supabase client (Realtime and Storage)
packages/triggers/   Scheduled tasks: job sync, alerts, cleanup
packages/ui/         ShadCN components
tests/e2e/           Playwright tests
```

`AGENTS.md` has the full list.

## Run it locally

Requirements: Node.js 26 (pinned in `.node-version`), pnpm 10 (pinned in `package.json`), a PostgreSQL database, a Supabase project (Realtime and Storage), a Trommel API to sync from, and an Anthropic or OpenRouter key. Use pnpm only: npm and yarn do not resolve the workspaces.

```bash
pnpm install --ignore-scripts
cp apps/web/.env.example apps/web/.env.local   # then fill it in
pnpm db:push
pnpm db:seed
pnpm dev                                        # http://localhost:8443
```

`apps/web/.env.example` documents every variable. The startup check validates the critical ones on boot. The main groups:

| Group | Variables | Needed |
| --- | --- | --- |
| Database | `DATABASE_URL` | Yes |
| Supabase | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Yes |
| Auth | `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, plus at least one sign-in method (email and password is on by default; LinkedIn, Pocket ID, GitHub, Google, Facebook and X are configured in `.env.example`) | Yes |
| AI | `ANTHROPIC_API_KEY` or `OPENROUTER_API_KEY` | At least one |
| Jobs backend | `EVER_JOBS_API_URL`, `EVER_JOBS_API_KEY` | Yes, for the sync |
| Scheduling | `CRON_SECRET`; with Trigger.dev also `TRIGGER_SECRET_KEY` and `TRIGGER_PROJECT_REF` | For the sync and alerts |
| Email | `EMAIL_PROVIDER`, `RESEND_API_KEY` or `SMTP_*` | Optional |
| Payments | `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED`, `STRIPE_*` | Optional |
| Maps | `GOOGLE_MAPS_BROWSER_KEY`, `GOOGLE_MAPS_MAP_ID` | Optional |
| Telemetry | `LANGFUSE_*`, `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_POSTHOG_KEY` | Optional |

## Commands

```bash
pnpm dev                              # dev server on port 8443
pnpm build                            # build every package and app
pnpm lint                             # ESLint, no warnings allowed
pnpm check-types                      # TypeScript
pnpm test                             # Jest unit tests
pnpm test --selectProjects ai         # one Jest project
pnpm test:e2e                         # Playwright
pnpm db:push                          # push the schema
pnpm db:generate                      # generate migration files
pnpm db:migrate                       # run migrations
pnpm db:seed                          # seed development data
pnpm db:studio                        # Drizzle Studio
```

Pass Jest flags without a `--` separator: pnpm 10 forwards it to Jest, which then finds no tests. [`docs/TESTING.md`](docs/TESTING.md) covers the tests.

## Releases and self-hosting

A tag of the form `v1.2.3` runs `.github/workflows/release-image.yml`, which publishes three images to GHCR:

- `ghcr.io/jrmatherly/assay-web`, the app;
- `ghcr.io/jrmatherly/assay-migrate`, the schema step that runs before it;
- `ghcr.io/jrmatherly/assay-docs`, the docs site.

Each image is tagged with the version (without the `v`) and the commit SHA. There is no `latest` tag. The release publishes nothing unless `ci.yml` passed on the tagged commit. [`docs/internal/SELF_HOSTING.md`](docs/internal/SELF_HOSTING.md) covers the build settings, the runtime environment, running the containers, and scheduling the sync without Trigger.dev.

## Documentation

| Document | What it covers |
| --- | --- |
| [`AGENTS.md`](AGENTS.md) | Commands, layout and conventions, for people and coding agents |
| [`docs/internal/SELF_HOSTING.md`](docs/internal/SELF_HOSTING.md) | Deploying the images |
| [`docs/TESTING.md`](docs/TESTING.md) | Running and writing tests |
| [`docs/upstream-review/deviations.md`](docs/upstream-review/deviations.md) | Every standing difference from upstream |
| [`docs/ARCHITECTURE-DECISIONS.md`](docs/ARCHITECTURE-DECISIONS.md) | Upstream's architecture decisions |
| [`docs/PRD.md`](docs/PRD.md) | Upstream's product requirements |
| [`docs/GAUZY-INTEGRATION.md`](docs/GAUZY-INTEGRATION.md) | Upstream's optional Ever Gauzy integration; not wired up, and nothing needs it |

The user docs are in `apps/docs` and are served at `/docs` on a running deployment.

## Contributing

Open an issue on [jrmatherly/Assay](https://github.com/jrmatherly/Assay/issues) before a large change. Branch off `develop`, prefer conventional commits, and use pnpm only. [`CONTRIBUTING.md`](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md) have the details. Assay is maintained by one person, so replies are best effort.

## Security

Serve Assay over HTTPS only. Report a vulnerability through GitHub's private vulnerability reporting on this repository (Security tab, "Report a vulnerability"), not in a public issue. [`SECURITY.md`](SECURITY.md) has the scope.

## License

Assay is licensed under the GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later), the license of upstream Ever Hust. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).

Copyright © 2026 Ever Co. LTD, for the upstream code.

### Network use (AGPL section 13)

If you run a modified version of Assay and let users reach it over a network, you must offer those users the Complete Corresponding Source of your version. This fork's source is published at <https://github.com/jrmatherly/Assay>.

### Trademarks

"Hust", "Ever Hust", "Ever Jobs", "Ever Gauzy" and the Ever Co. logos are trademarks of Ever Co. LTD. They are not licensed under the AGPL. Assay is an independent fork and is not the official Hust service.
