# Docs site plan review (2026-12-05)

An independent read-only review of `docs/superpowers/specs/completed/2026-12-05-docs-site.md` and
`docs/superpowers/plans/completed/2026-12-05-docs-site.md`, run at `506f72f` before any task started. The
session that requested it checked the starred findings against the code before acting. Rulings
are the requesting session's; the owner deferred the legal sign-off to its recommendations
(2026-12-05). Nothing here is legal advice.

Verdict: ready with fixes. No contradiction with the owner's decisions D1 to D10 or the spec's
"Answered by the owner" section.

## Findings and rulings

| Id | Finding | Ruling |
| --- | --- | --- |
| C1 | `DOCS_SMTP_PROVIDER` was added to Task 2 only. It is missing from `Operator` and `loadOperator` (Task 1), the Dockerfile's build args and guard test (Task 4), `check-release.sh` and its tests and the release `build-args` (Task 6), and Task 8's variable list. Task 2's tests also contradict its one-argument `recipients` signature. The owner's release would fail at the docs build after web and migrate are pushed. | Fix across Tasks 1, 2, 4, 6, 8: `smtpProvider?: string` on `Operator`, required when `services` has `smtp`; `recipients(ids, op)`; twelve build args; `check-release.sh` refuses a blank provider when `smtp` is listed, with a test; seven new variable names. Replace the stale "three open questions" and `<answer N>` placeholders with the spec's Configuration values. |
| C2* | `scrub_denylist=${{ secrets.DOCS_SCRUB_DENYLIST }}` through build-push-action's `secrets:` input breaks on a multi-line denylist (verified: plan lines 598 and 615; home-cluster uses an env var). | Fix: step `env: SCRUB_DENYLIST: ${{ secrets.DOCS_SCRUB_DENYLIST }}` (CI adds the placeholder fallback) and `secret-envs: scrub_denylist=SCRUB_DENYLIST`, as `home-cluster/.github/workflows/docs-image.yaml:51-55` does; the Task 6 test expects that form. |
| I1 | `check-release.sh` tests only blankness, so a malformed value (an `http://` URL, a bad date, an unknown service id) first fails in release after two images are pushed. | Fix: build the docs image first in `release-image.yml`, so a failed release pushes nothing and a re-run after fixing the variable recovers. Reword D18 and the risks. |
| I2 | `typecheck` loads `astro.config.ts`, which calls `loadOperator(process.env)`, but the script gets no env file. | Fix: a `typecheck:example` script with `--env-file=operator.example.env`, used by the local steps; same for lint if it loads the config. |
| I3* | Pocket ID and Langfuse run on the operator's own servers in this deployment (home-cluster `helmrelease.yaml.j2:58,65`). | Fix: add a `langfuse-self-hosted` id and word `pocket-id` as the operator's own sign-in service. Owner's value: `cloudflare,pocket-id,anthropic,langfuse-self-hosted,smtp,supabase,google-maps`. |
| I4 | The inventory misses: session rows hold IP and user agent (`packages/db/src/schema/users.ts:72-73`); job cards load company logos from the source's host (`job-card.tsx:216-218`); session lifetime is 7 days, renewed on use after a day (better-auth 1.7.29 default, no override); cleanup has four rules and defaults to dry-run, and the owner's cluster does not set `JOBS_CLEANUP_MODE`, so nothing is deleted today; account deletion leaves Langfuse traces (they carry the user id) and 30-day database backups; server logs carry email addresses (`packages/auth/src/index.ts:85,110,185`); no "remove my CV" action (a re-upload replaces it); chat history has its own delete; more browser storage (`job-store.ts:57`, `use-local-storage.ts:63`, `onboarding-gate.tsx:52`); D16's "every signed-in account" is wrong for guests. | Fix all in the spec's inventory and the privacy page task. |
| I5 | The workspace Docker stack (`~/dev/washplant/docker-compose.yml:33-35`, `env.example:77-80`) still passes the two removed build args. | Fix: a Task 7 step edits both (outside the repo, no commit) and asks the owner to drop them from `.env`. |
| I6* | There is no app `favicon.ico`; only `apps/web/public/favicon.svg` (verified). | Fix: copy `favicon.svg`; Nimbus accepts it. |
| I7* | `fork-independence.test.ts:362` pins `APP_URL` immediately followed by `GH_TOKEN` (verified). | Fix: add the `DOCS_*` and `HAS_SCRUB_DENYLIST` lines after `GH_TOKEN`. |
| I8* | Inverting `fork-independence.test.ts:68-71` keeps the two ARG names as literals, so two of the plan's "prints nothing" greps are wrong (verified). | Fix: delete that test; `docs-redirects.test.ts` already pins that the config reads neither variable. |
| I9 | Docs-to-app links go through Astro's client router and hover prefetch. | Fix: Task 9 adds a check that each docs-to-app link does a full page load with a clean console. |
| M1 | The starter has `src/lib/cn.ts`, but the byte-identical exemption covers all of `lib/`. | Fix: exempt only the files the plan adds. |
| M2 | The middleware would fill JSON responses with raw values. | Fix: don't fill JSON; the dist grep fails the build on a leftover token. |
| M3 | A mixed-case token passes the fill and the grep; a token in a heading reaches the TOC slug. | Fix: `content.test.ts` refuses `@@` on headings and any token not matching `^@@[A-Z_]+@@$`. |
| M4 | The self-hosting page can't show an example email or `ghcr.io/jrmatherly/...` (scrub and content test). | Fix: say so in the pages task. |
| M5 | `apps/web/.env.example:435-438` is the section header for the two removed settings. | Fix: remove 435-444. |
| M6 | Redirects could target `/docs/privacy/` (trailing slash) to match the canonical URL. | Adopt. |
| Y1 | `DOCS_PAGES` and its guard test duplicate the sitemap Nimbus already emits (`/docs/sitemap-index.xml`). | Adopt: `robots.ts` lists the docs sitemap as a second `sitemap` entry; drop `DOCS_PAGES`, its file and test. This satisfies decision 9 with less machinery. |
| Y2 | The payments-on pricing branch reads `plans.ts` for prices upstream set. | Keep: decision 7 asks for the page from the plan definitions so payments can be turned on later. |
| Y3 | Nineteen service sentences when the deployment uses seven. | Adopt: write sentences for the owner's seven ids plus `openrouter`, `resend` and `stripe` (the other code paths a self-hoster is most likely to turn on). Any other id fails the build with a message to add its sentence. |

## Recommended legal answers (owner deferred to these, 2026-12-05)

| Item | Answer | Evidence |
| --- | --- | --- |
| Recipients | Cloudflare, Anthropic, Supabase (CV files, East US), Apple iCloud Mail (email), Google Maps (map and place searches). The operator's own servers: database, backups, sign-in (Pocket ID), AI traces (Langfuse). In prose, always: Gravatar gets a hash of the email; job sources' image hosts see the visitor's IP; the browser's push service if notifications are on; any AI provider whose key the user adds. Not used: Stripe, Sentry, PostHog, Vercel, Resend, Novu, social sign-in. | home-cluster `helmrelease.yaml.j2:58-66`, `user-avatar.tsx:76`, `job-card.tsx:217`, owner answers |
| Data location | As answered, plus "AI traces and database backups are on the same servers". | Spec "Answered by the owner" |
| Retention | Say what happens today: nothing personal is deleted automatically; chats, CVs and the profile stay until the user deletes them or the account; a session ends 7 days after last use; verification links last 24 hours (`packages/auth/src/index.ts:98`); deleted data can remain in backups up to 30 days; AI traces are kept until deleted and deleted on request. Do not state the cleanup job's periods while it runs in dry-run. | `cleanup.ts:41-42`, home-cluster `objectstore.yaml:7` |
| Deletion and export | "Delete account" removes database rows and files at once; traces and backups follow the retention above; export is a JSON download; requests to the contact address are answered within 30 days. | `apps/web/app/api/user/account/route.ts:161,190`, `apps/web/app/api/user/export/route.ts:26` |
| Effective date | The day the release that first serves the pages is tagged; change it only on a material change. | Spec D26 |
| Minimum age | 18 or older; not directed to children under 13. | Sign-in is operator-issued (Pocket ID) |
| Cookies | Strictly necessary only: the session cookie and its 5-minute cache, `NEXT_LOCALE` (one year), local storage for interface state; Cloudflare may set a security cookie. No analytics or advertising cookies, so no consent banner. | `language-switcher.tsx:59`, `sidebar.tsx:438`, `packages/auth/src/index.ts:161-165` |
| AGPL source offer | About and Terms state AGPL-3.0-or-later, link the source (`@@SOURCE_REPO@@`) and credit upstream; the licence governs the code and the terms govern the hosted service. Add a "Source" link beside the login page's legal links: the app has no source link in its interface, and AGPL section 13 asks for one to network users. | grep: only `settings/api-docs/page.tsx:623`, `lib/openapi-spec.ts:18` |
| Warranty | Conspicuous capitals: provided "AS IS" and "AS AVAILABLE", no warranty of merchantability, fitness, non-infringement, accuracy of AI output, or of finding a job. | Free service |
| Liability | No indirect or consequential damages; total liability capped at the greater of fees paid in the last 12 months or US$50, to the extent the law allows. No arbitration or class-action waiver. | Judgment |
| Governing law | Laws of the State of Georgia, USA, without its conflict-of-law rules; state and federal courts in Georgia; no county named. | Decision 6 |
| Service terms | Accounts at the operator's discretion and may be suspended; no uptime promise; AI output is not professional advice and the user answers for what they send employers; the user keeps their content and licenses it only to run the service; changes posted with a new effective date. | Judgment |
| Scope | Run from the United States for users there, data processed in the United States; access, export and deletion offered to everyone. | Judgment |

## Not checked by the reviewer

Prototype results, a `.ts` import from `next.config.ts`, gateway precedence, GHCR visibility,
whether `build-args` survive commas and quotes (avoid double quotes in values), Georgia privacy
or breach-notice statutes in force in December 2026, whether self-hosted Langfuse can enforce a
retention period, and whether the cluster secret holds an OpenRouter key.
