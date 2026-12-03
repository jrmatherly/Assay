# Deviations from upstream

This repo is a fork of [`ever-co/ever-hust`](https://github.com/ever-co/ever-hust), started on 2026-12-03 from upstream `develop` at `9e671e8`. It ports upstream changes one at a time and never merges (`.claude/skills/upstream-review/SKILL.md`).

This table holds the standing decisions that settle how an upstream change is classified. The `upstream-review` skill reads it before classifying. A new standing deviation gets a row. A row names where the decision is recorded, so a reviewer can check it instead of trusting the table.

| Upstream | Ours | Since | Verdict for an upstream change | Recorded in |
| --- | --- | --- | --- | --- |
| `CLAUDE.md` is one 40 KB file that every fix appends a paragraph to (33 of the last 40 non-merge upstream commits before the fork point touched it) | `CLAUDE.md` imports `AGENTS.md` and stays short. Area knowledge lives in path-scoped files under `.claude/rules/` | 2026-12-03 | ADAPT, always by hand: the `CLAUDE.md` hunk never applies. Put the invariant and the test that guards it into the matching rule file, in one or two sentences. | `CLAUDE.md`, `.claude/rules/` |
| `AGENTS.md` and `CLAUDE.md` both exist with overlapping content, so Claude Code read only `CLAUDE.md` | `AGENTS.md` is the shared source; `CLAUDE.md` starts with `@AGENTS.md` | 2026-12-03 | Keep the import on any port that touches `CLAUDE.md`. Cross-tool facts go to `AGENTS.md`. | `CLAUDE.md` line 1 |
| `.claude/settings.json` hooks read `$CLAUDE_FILE_PATH`, which Claude Code does not set, and the `.env` guard exits 1, so neither hook did anything | `.claude/hooks/protect-env.sh` reads the tool input from stdin, blocks with exit 2 and fails closed. The Prettier-on-edit hook is removed: the code is not Prettier-clean, so it would rewrite whole files and break ports. `npm` and `yarn` installs are denied | 2026-12-03 | SKIP upstream changes to the old inline hook commands. ADAPT a new hook idea into `.claude/hooks/`. | `.claude/settings.json`, `.claude/hooks/` |
| The security reviewer agent and both skills call the product "Ever Jobs"; the agent pins an old model id | Product named Hust; the agent uses the `sonnet` alias | 2026-12-03 | ADAPT at most. | `.claude/agents/`, `.claude/skills/` |
| `upstream` was this clone's `origin`, with a working push URL | The remote is named `upstream`, its push URL is dead (`no-push://upstream-is-read-only`), and pushing to it, merging it and pulling from it are denied in `.claude/settings.json` | 2026-12-03 | Fork-only. | `git config remote.upstream.pushurl`, the driver's `ensure_upstream` |
| No record of a fork | `docs/upstream-review/` (watermark, decision logs, this table) and a `Fork` section in `AGENTS.md` | 2026-12-03 | Fork-only. | this directory |
| Transactional email goes through Resend only | SMTP is a second provider (`EMAIL_PROVIDER`, `SMTP_*`). `getResend()` in `packages/email/src/index.ts` returns the active provider's client, so `send.ts` is unchanged. The job-alert and nudge cron routes wrap their run in `withEmailRunLock`. `packages/email` depends on nodemailer | 2026-12-03 | ADAPT a change to `packages/email/src/index.ts` or to the two cron routes by hand, keeping the provider switch and the lock. A change to `send.ts` applies as is unless it passes a new field to `emails.send` (anything beyond `from`, `to`, `subject`, `html`): then extend `packages/email/src/smtp.ts`, which refuses unknown fields. A new email must go through `getResend()`. Expect `pnpm-lock.yaml` hunks to need a re-run of `pnpm install`. | `docs/superpowers/specs/2026-12-03-smtp-email-provider.md` |

## Undecided

These are open. Until one is decided, an upstream change in its area is MONITOR, not SKIP.

| Question | Why it matters for a review |
| --- | --- |
| Does the fork keep upstream's deploy and publish workflows (`.github/workflows/deploy-do-*.yml`, `docker-build-publish-*.yml`, `docs-*.yml`, `harvest-hust-prod-env.yml`, `trigger-*.yml`, `.deploy/k8s/`)? | They target upstream's DigitalOcean cluster, registry and secrets. If the fork never deploys there, changes to them are SKIP. |
| Does the fork keep the `claude.yml` and `claude-code-review.yml` workflows? | They run Claude on upstream's pull requests with upstream's secrets. |
| Does the fork keep the name "Hust", the `hust.so` domain and the `@ever-hust/*` package scope? | A rename would make every port need a rewrite step. The driver's `fork_paths` function is the place for one. |
| Does the fork keep Supabase for storage and realtime, and Trigger.dev for schedules? | The local Docker stack runs without either. Replacing one is a large standing deviation that most upstream storage, realtime and sync commits would then touch. |
| Which upstream Ever Jobs does this fork sync from: `api.everjobs.ai` or the forked `ever-jobs`? | `packages/jobs-api` follows the Ever Jobs search contract. If the two forks drift, a contract change needs a review on both sides. |
