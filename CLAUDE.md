@AGENTS.md

# Claude Code notes

`AGENTS.md` (imported above) is the source of truth for commands, layout, conventions and the standalone-first rule. This file holds only what it does not say. Area-specific rules are in `.claude/rules/` and load when you open a matching file.

## Product

Hust (hust.so) is an AI job search platform. The main screen is split: an AI chat on the left, a jobs canvas on the right that the chat's tool results update. Sign-in is LinkedIn OAuth through BetterAuth. License: GNU AGPL-3.0-or-later (Copyright © 2026 Ever Co. LTD).

## More commands

```bash
pnpm format                                 # Prettier over ts, tsx, md, json
pnpm test -- --selectProjects ai            # One Jest project
pnpm test -- --testPathPatterns rate-limit   # One test file
ANALYZE=true pnpm build                     # Bundle analysis report
```

## Stack

- Next.js 16.4 (App Router, React 19, Server Components, Turbopack), Tailwind CSS 4.1, ShadCN UI in `packages/ui/`
- BetterAuth v1 (LinkedIn OAuth, session cookies)
- PostgreSQL on Supabase with Drizzle ORM
- Vercel AI SDK v6 with Claude models, direct Anthropic or through OpenRouter
- Langfuse for AI tracing and prompt management
- Stripe subscriptions, Resend with React Email, Trigger.dev scheduled tasks
- Rate limiting is in-memory per pod by default, with optional Redis and Upstash paths (`docs/internal/RATE_LIMITING.md`)
- Jest with ts-jest for unit tests, Playwright for E2E

## Claude Code setup in this repo

- A hook blocks edits to `.env` files other than `.env.example`. Ask the user to change secrets.
- A hook runs Prettier on each file you edit once dependencies are installed.
- `npm install`, `npm ci` and `yarn` are denied in `.claude/settings.json`.
- Skills: `/db-migration`, `/new-ai-tool`, `/upstream-review`. Subagent: `security-reviewer`.
- Sessions are interactive: commit or push only when asked.
