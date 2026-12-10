@AGENTS.md

# Claude Code notes

`AGENTS.md` (imported above) is the source of truth for commands, layout, conventions and the standalone-first rule. This file holds only what it does not say. Area-specific rules are in `.claude/rules/` and load when you open a matching file.

## Product

Hust (hust.so) is an AI job search platform. The main screen is split: an AI chat on the left, a jobs canvas on the right that the chat's tool results update. Sign-in goes through BetterAuth (`.claude/rules/auth-guests.md`). License: GNU AGPL-3.0-or-later (Copyright © 2026 Ever Co. LTD).

## More commands

```bash
pnpm format                                 # Prettier over ts, tsx, md, json
pnpm test --selectProjects ai               # One Jest project
pnpm test --testPathPatterns rate-limit     # One test file
ANALYZE=true pnpm build                     # Bundle analysis report
```

## Releasing

Read "The image" in `docs/internal/SELF_HOSTING.md` before creating a tag. Tag, by SHA, a commit that has a green push-started `ci.yml` run (`gh run list --workflow ci.yml --event push --commit <sha>`): a push that only touches `paths-ignore` paths (`docs/**`, `.claude/**` and others) starts none.

## Stack

- Next.js 16.4 (App Router, React 19, Server Components, Turbopack), Tailwind CSS 4.1, ShadCN UI in `packages/ui/`
- BetterAuth v1 (social providers, Pocket ID, email and password, guests; session cookies)
- PostgreSQL on Supabase with Drizzle ORM
- Vercel AI SDK v6 with Claude models, direct Anthropic or through OpenRouter
- Langfuse for AI tracing and prompt management
- Stripe subscriptions, React Email sent through Resend or SMTP, Trigger.dev scheduled tasks
- Rate limiting is in-memory per pod by default, with optional Redis and Upstash paths (`docs/internal/RATE_LIMITING.md`)
- Jest with ts-jest for unit tests, Playwright for E2E

## Claude Code setup in this repo

- `.env` files other than `.env.example` are closed to Claude: `Read` deny rules in `.claude/settings.json` block reading them, and `.claude/hooks/protect-env.sh` blocks Edit and Write on any `.env` path except `.env.example`. The deny rules also cover shell redirects and `cat`, `sed` or `tee` on those paths; a script or a recursive `grep` can still reach the file. Ask the user to change secrets.
- Nothing formats on save. The code is not Prettier-clean (no `.prettierrc`, many long lines), so formatting a whole file rewrites lines you did not touch and makes upstream ports fail to apply. Match the style around your edit and do not run `pnpm format` over files you are not changing.
- `npm install`, `npm ci` and `yarn` are denied in `.claude/settings.json`.
- Skills: `/db-migration`, `/new-ai-tool`, `/upstream-review`. Subagent: `security-reviewer`.
- Sessions are interactive: commit only when asked, and push only when asked. `origin` is the fork's repository (`jrmatherly/Assay`, public), and a push publishes what it carries. `upstream` has a dead push URL, and push, merge and pull of it are denied.
