# AGENTS.md

This file provides guidance to all AI coding assistants (GitHub Copilot, Google Gemini, Cursor, Windsurf, Claude Code, etc.) when working with this repository.

> [!CAUTION]
> **This project uses pnpm exclusively.** Do NOT use `npm` or `yarn` — they will fail to resolve workspace dependencies. The root `package.json` pins the exact pnpm release in its `"packageManager"` field (pnpm 10), and workspaces are defined in `pnpm-workspace.yaml`.

## Quick Reference

| Item                  | Value                                |
| --------------------- | ------------------------------------ |
| **Package Manager**   | pnpm 10 (NOT npm, NOT yarn)          |
| **Dev Server**        | `pnpm dev` → http://localhost:8443   |
| **Framework**         | Next.js 16.4 (App Router, Turbopack) |
| **Monorepo**          | Turborepo with pnpm workspaces       |
| **Package Namespace** | `@ever-hust/*`                       |
| **Workspace Config**  | `pnpm-workspace.yaml`                |
| **Node Version**      | 26 (exact pin in `.node-version`)    |

mise reads `.node-version` only when its `idiomatic_version_file_enable_tools` setting includes `node`; otherwise prefix commands with `mise exec node@26.13.1 --`.

## Commands

```bash
pnpm install              # Install all dependencies
pnpm dev                  # Start dev server (port 8443, Turbopack)
pnpm build                # Build all packages and apps (via Turborepo)
pnpm lint                 # Lint all packages (eslint --max-warnings 0)
pnpm check-types          # Type-check all packages
pnpm test                 # Run all Jest unit tests
pnpm test:e2e             # Run Playwright E2E tests
pnpm db:push              # Push schema changes to database
pnpm db:migrate           # Not used: the schema is push-managed (.claude/rules/database.md)
pnpm db:generate          # Not used: the schema is push-managed (.claude/rules/database.md)
pnpm db:seed              # Seed database with test data
pnpm db:studio            # Open Drizzle Studio GUI
```

## Monorepo Structure

```
apps/web/                  — Next.js application (the product)
apps/docs/                 — Astro + Nimbus docs site, served at /docs (own pnpm workspace)
packages/ai/               — AI orchestrator, tools, model router, prompts
packages/auth/             — BetterAuth (sign-in providers, guests) + welcome email hook
packages/config/           — Shared configuration
packages/cv-parser/        — CV/resume parsing
packages/db/               — Drizzle ORM schemas + database client
packages/email/            — React Email templates + Resend sender
packages/eslint-config/    — Shared ESLint configs (base, next, react-internal)
packages/jobs-api/         — Ever Jobs external API client (circuit breaker + retry)
packages/notifications/    — Notification provider registry (Novu, Resend plugins)
packages/plugin/           — Base plugin contract (AI providers, notification providers)
packages/plugins/          — Provider plugins: anthropic, google, openai, openrouter, notify-novu, notify-resend
packages/rate-limit/       — Rate limiter with in-memory and Redis backends
packages/stripe/           — Stripe checkout, portal, webhooks, plan definitions
packages/supabase/         — Supabase client (Realtime + Storage)
packages/triggers/         — Trigger.dev scheduled tasks (job sync, alerts, cleanup)
packages/typescript-config/— Shared tsconfig presets
packages/ui/               — ShadCN components (import as @ever-hust/ui/<name>)
packages/utils/            — Shared utilities and constants
```

## Key Conventions

- **UI imports**: `import { Button } from "@ever-hust/ui/button"` (direct file exports, no barrel)
- **Workspace deps**: Use `"@ever-hust/<pkg>": "workspace:*"` in `package.json`
- **API routes**: Authenticate a user route via `requireSessionUser()` (other checks: `.claude/rules/api-routes.md`), validate with Zod, use `apiBadRequest()`/`apiError()` helpers
- **Testing**: Jest unit tests live alongside source as `*.test.ts`; Playwright E2E in `tests/e2e/`
- **DB client**: Lazy singleton via Proxy — only connects on first access
- **Environment**: Copy `apps/web/.env.example` → `apps/web/.env.local`; startup checks validate critical vars on boot. Never commit or edit real `.env` files; document new variables in `.env.example`

## Standalone-First Principle (Gauzy integration is optional)

> [!IMPORTANT]
> **Hust must always build, run, and ship without any Gauzy product.** The only hard external
> dependency is the **Ever Jobs API** (`packages/jobs-api`). Hust owns its own auth (BetterAuth +
> LinkedIn), users, DB, and apply flow.

Hust *optionally* integrates with the wider **Ever Gauzy** platform (for the agency/company
scenario) via two future seams, both through the **Gauzy AI API** and both off by default:

- **Seam A — Auto-apply:** default is manual apply (open the apply URL); optional auto-apply hands
  the application to Gauzy AI's `AutomationTask` queue + the Ever Gauzy AI Automation client.
- **Seam B — Identity/employee/org/tenant sync (SSO):** default is own BetterAuth + LinkedIn;
  optional SSO mirrors employees from Ever Gauzy API via a shared JWT and `external*Id` refs.

When adding/reviewing any Gauzy-related feature, keep these invariants:

1. **No hard Gauzy dependency** — standalone must work with zero Gauzy config.
2. **Flagged + adapter + graceful fallback** to the standalone behavior.
3. **Integrate via the Gauzy AI API**, not by embedding Gauzy internals.

Full design: [`docs/GAUZY-INTEGRATION.md`](docs/GAUZY-INTEGRATION.md).

## Important Notes

- `packages/jobs-api/` is a client for the **external** Ever Jobs API service — do not rename its API references to "Hust"
- The dev server runs on port **8443** (configured in `apps/web/package.json`)
- When every task of a plan under `docs/superpowers/plans/` has landed, release included, mark its Status finished and move it to `plans/completed/` (its spec, if any, to `specs/completed/`) in one commit, fixing every `git grep` hit on the old paths.

## Area Rules

Detailed rules for each area live in `.claude/rules/`. They record invariants learned from real
incidents and the test that guards each one. **Read the matching file before changing code in
that area.** Claude Code loads one automatically only when its Read, Write or Edit tool opens a
matching file. Code returned by a code-index tool (CodeGraph, Serena) or a wrapped shell read
loads none, so open the rule file itself before planning a change there. Other assistants
always open them by hand.

| File                                      | Read before touching                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------------- |
| `.claude/rules/api-routes.md`             | `apps/web/app/api/**`, id and pagination parsing, rate limiting                 |
| `.claude/rules/ai-chat.md`                | `packages/ai/**`, the chat route, chat and canvas components, prompts           |
| `.claude/rules/database.md`               | `packages/db/**`, apply/favorite/hide writes, `users.preferences` writes        |
| `.claude/rules/auth-guests.md`            | `packages/auth/**`, `apps/web/proxy.ts`, guest accounts, auth emails            |
| `.claude/rules/storage-cvs.md`            | `packages/supabase/**`, CV and avatar uploads, account deletion                 |
| `.claude/rules/referrals-organizations.md` | Referral links and invites, organization invitations                            |
| `.claude/rules/env-startup.md`            | Environment variables, startup checks, `NEXT_PUBLIC_*` reads, telemetry         |
| `.claude/rules/web-ui.md`                 | `apps/web/components/**`, `apps/web/hooks/**`, `packages/ui/**`                 |
| `.claude/rules/unit-tests.md`             | Jest tests, dependency and toolchain bumps                                      |
| `.claude/rules/e2e-tests.md`              | `tests/e2e/**` (Playwright, rate-limit and live-LLM helpers)                    |
| `.claude/rules/docs-site.md`              | `apps/docs/**`, `.deploy/docs/**` (pages, tokens, the docs image)               |
| `.claude/rules/jobs-sync.md`              | `packages/triggers/**`, `packages/jobs-api/**`, the sync and cron routes        |
| `.claude/rules/billing.md`                | `packages/stripe/**`, the Stripe routes, webhook idempotency, credit packs      |
| `.claude/rules/inbox-sync.md`             | The inbox sync and prune, `apps/web/lib/mail.ts`, the inbox classifier          |

## Fork

This repository is a fork of `ever-co/hust` (named `ever-co/ever-hust` until upstream dropped the `ever-` prefix on 2026-12-06; GitHub redirects the old name). It ports upstream changes one at a time and never merges upstream.

- The fork point, the last reviewed upstream commit and every review's verdicts are under `docs/upstream-review/`.
- [`docs/upstream-review/deviations.md`](docs/upstream-review/deviations.md) lists where this fork differs on purpose. Check it before changing anything it names, and add a row when you introduce a new standing difference from upstream.
- "Upstream wrote it this way" is not a reason to keep something wrong. Fix text or code that is wrong for this fork, and note the port cost in its `deviations.md` row. This covers corrections, not style rewrites of upstream files, and not the code rename, which waits (see the fork-name row in `deviations.md`).
- A commit that brings an upstream change in ends with `Ported from upstream <full sha>`.
- Never `git merge` or `git pull` from `upstream`, and never push to it. CI's Fork history job (`.github/scripts/fork-history.sh`) fails when the merge base of HEAD and upstream moves past `forkPointSha` in `docs/upstream-review/watermark.json`. `origin` is `jrmatherly/Assay`, the fork's own repository. Push to it only when the owner asks. The repository is public, so a push publishes what it carries. Keep LAN addresses, secrets, tracker issue keys and the private names of the owner's infrastructure out of tracked files and commit messages, and write repo-relative paths, not `/Users/...` ones. Notes that need them go in `private/` or `.remember/`, both gitignored.
- Upstream records each fix as a paragraph in `CLAUDE.md`. Here that knowledge goes into the matching file under `.claude/rules/`.
- Claude Code: run the `upstream-review` skill. Other agents: follow `.claude/skills/upstream-review/SKILL.md` by hand; the driver script it names is plain bash.
