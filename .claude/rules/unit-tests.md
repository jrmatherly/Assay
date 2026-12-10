---
paths:
  - "**/*.test.ts"
  - "jest.config.ts"
  - "**/package.json"
  - ".deploy/**"
  - ".github/workflows/**"
  - ".github/actionlint.yaml"
  - ".node-version"
---

# Jest unit tests and dependency bumps

- Unit tests live beside the source as `*.test.ts`, or in a `__tests__/` folder next to it (`apps/web/lib/__tests__/`).
- Jest projects in `jest.config.ts`: `ai`, `auth`, `stripe`, `rate-limit`, `cv-parser`, `jobs-api`, `db`, `utils`, `email`, `triggers`, `supabase`, `web-lib`. Run one with `pnpm test --selectProjects ai`, one file with `pnpm test --testPathPatterns rate-limit`. Put Jest flags straight after `pnpm test`, never after a `--`: pnpm 10 hands the `--` to Jest, which then reads every flag as a path pattern, so `pnpm test -- --selectProjects ai` ends with "No tests found" and `pnpm test -- --testPathPatterns x` only works by accident. Upstream docs under `docs/specs/` still show the `--` form.
- `ts-jest` runs with `isolatedModules: true` to avoid running out of memory on the AI SDK and Zod generics, and with `diagnostics: false`, so Jest never type-checks: a test with type errors passes. Before a commit that touches `.ts` or `.tsx`, run `pnpm check-types` and `pnpm lint` (CI runs both). In `packages/ai`, an AI SDK tool's `inputSchema` is typed `FlexibleSchema`: parse it in a test through `zodInput(tool)` (`src/tools/__tests__/zod-input.ts`).
- A unit test passes with `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED` both `true` and unset (CI runs both). Pass `enabled` to the `apps/web/lib/payments.ts` helpers, or set and restore the variable around the call for server code that reads it per call (`withFlag` in `packages/ai/src/payments.test.ts`).
- `*.integration.test.ts` files race real Postgres transactions. Each is opt-in locally through an env var, and CI's E2E job sets them all (see `.claude/rules/database.md`).

## Guards a bump must pass

- `apps/web/lib/__tests__/toolchain-versions.test.ts` fails when a Node bump misses a Dockerfile stage, a workflow, `.node-version`, an `engines.node` or an `@types/node`, or when an `@next/*` package is off the exact `next` pin.
- `packages/auth/src/better-auth-contract.test.ts`, `apps/web/lib/__tests__/mail-smtp-sink.test.ts` and `packages/email/src/smtp-sink.test.ts`: a better-auth or nodemailer bump must pass all three (details in `.claude/rules/auth-guests.md`).
- `apps/web/lib/__tests__/repo-docs.test.ts` fails when `AGENTS.md` or `CLAUDE.md` name a pnpm major other than the root `packageManager`. A pnpm major bump updates the docs. The pnpm check reads those two files only, so also check `.claude/rules/` by hand. It also fails when an agent file (those two, `.claude/rules`, `.claude/agents`, the skills) names a repo path git doesn't know (tracked or new; a gitignored file a local run generated counts as missing, as in CI's checkout: the E2E admin auth file passed locally and failed CI on 2026-12-10), or a rule's `paths:` glob matches no file. It reads backticked paths, bare paths in fenced blocks, and package-relative `src/...` paths, which must exist in some package. A rename updates them in the same commit. It checks that paths exist, not that what the text says about them is true. `.claude/**` is in CI's `paths-ignore`, so a change to agent files alone runs it only locally.
- `apps/web/lib/__tests__/fork-independence.test.ts` fails when a workflow is not SHA-pinned, lacks `concurrency`, `permissions` or emoji names, or when upstream's registry, hosts or project ids come back. An upstream port that touches `.github/workflows/`, `.deploy/web/Dockerfile`, `trigger.config.ts` or `packages/jobs-api/src/index.ts` must pass it.

## Workflows

- After editing `.github/workflows/`, run `actionlint` and `zizmor --offline .github/workflows/` (through `mise x zizmor@<version> --` if the bare command fails); CI runs neither. A new action must also be on the repository's Actions allow-list, or the job fails before it starts.
