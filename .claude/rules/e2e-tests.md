---
paths:
  - "tests/e2e/**"
  - "playwright.config.ts"
---

# Playwright E2E tests

- Specs live in `tests/e2e/` and run against `http://localhost:8443` (`pnpm test:e2e` starts the server itself: the dev server locally, the production build in CI). Signed-in specs are `tests/e2e/authed/*.authed.spec.ts`.
- A local run needs no `apps/web/.env.local`: `scripts/e2e-local.sh [playwright args]` drops and recreates a seeded database (default `e2e_local` on the `assay-it-pg` container; local servers only) and passes CI's placeholder settings as environment variables, with one worker as in CI but no retries, so a flaky spec fails here. Keep its variables in step with the e2e job in `ci.yml`. It refuses to start while port 8443 is taken, since Playwright would reuse that server. An `apps/web/.env.local`, if present, still fills the settings it leaves unset.
- A flake that shows only in CI is reproduced against a production build, as CI serves it: `pnpm build` (with the e2e job's build variables from `ci.yml`), then `CI=1 scripts/e2e-local.sh <spec> --repeat-each=40 --retries=0`. The dev server renders more slowly: `mobile-top-bar.authed.spec.ts` read its frame samples before any frame at the new path 1 time in 40 against `next start` and 0 in 60 against `next dev`, and now polls for that frame first (2026-12-11).
- `tests/e2e/authed/inbox-thread.authed.spec.ts` gives the shared E2E user a mailbox (`imap.invalid`) and one inbound message while it runs, and deletes both after. A spec that expects the Inbox connect screen would flake beside it under parallel workers.
- Never write a seeded job's id as a literal. Job ids start at 1 only on an empty database, and the dev seed adds its jobs after whatever is there. `seededJobIds()` (`tests/e2e/seeded-jobs.ts`) returns the first four seeded jobs by id, each with one owner except the first: the first is favorited (by `favorites.authed.spec.ts` and by `mobile-top-bar.authed.spec.ts`; each removes the favorite after, and the second checks the toggle answered `favorited: true`, since the POST unfavorites a job already favorited), the second evaluated (`auth.setup.ts`, read by `recommended.authed.spec.ts`), the third hidden, the fourth applied. CI empties `jobs` and resets its id sequence right before the seed, on its throwaway database only. `jobs.spec.ts` keeps `/jobs/1` and `/api/jobs/1`: those test the redirect and a 200-or-404 answer, not seeded data.
- `pnpm check-types` also type-checks the specs and `playwright.config.ts` (`tsc -p tests/e2e`, config `tests/e2e/tsconfig.json`), since Playwright runs them without a type check: `chat-slide-over.authed.spec.ts` imported `Page` from the rate-limit helper, which does not export it (2026-12-11). Import Playwright's types from `@playwright/test`.
- CI builds with `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED` unset (who gets paid access then: `api-routes.md`), and a local run may have it on in `apps/web/.env.local`. A spec that reads a plan, limit or counter accepts both, as `account.authed.spec.ts` does for `/api/user/usage`.

## Rate limits (T-3028)

The admin specs (`admin.authed.spec.ts`) sign in as their own local-only admin user, with its own rate-limit budget. Its guard checks the database host and name (Admin specs, below). Every other authed spec signs in as the same user, whose `authenticated` budget is 100 requests a minute. One dashboard page load spends about 8, and CI runs the specs one after another, so a spec can get a 429 for what the specs before it spent.

- `tests/e2e/helpers/rate-limit.ts` waits it out. Never raise or bypass the limit.
- An authed spec that calls the API imports `test` and `expect` from that helper. Its `request` fixture resends a request after Retry-After (capped at the 60 s window, plus 5 s) while it answers 429, for one window in all (`sendWithRateLimitRetry`), and adds that wait to the test timeout.
- A spec that loads a dashboard page runs the flow in `retryOnceAfterRateLimit`. It runs the flow once more when it failed after any of the page's own API calls answered 429 (a 429 on the dashboard's profile check shows the onboarding wizard). The retry comes after a whole window on about:blank, because Retry-After frees one slot and a page load needs about 8. Its describe timeout is `PAGE_FLOW_TEST_TIMEOUT_MS`.
- `tests/e2e/rate-limit-helpers.spec.ts` covers the helpers without a server.

## Admin specs

- `auth.setup.ts` also signs in `e2e.admin@hust.test` with the `admin` role and saves its state to `ADMIN_AUTH_FILE`, a gitignored file beside `user.json` that only exists after a setup run (so no rule names its path: `repo-docs.test.ts` checks every named path exists, and CI's checkout has none). Its rate-limit budget is its own. Never seed an admin in `packages/db/src/seed.ts`, which is also the dev seed.
- The role is written only to a database on `localhost` or `127.0.0.1` whose name has a `test`, `e2e`, `local` or `it` word (`e2e_local` locally, `hust_test` in CI), because a `localhost` port-forward to a real database passes the host check and the admin's password is in this public repo. A URL with no database name fails. With any other `DATABASE_URL` the admin setup skips, never throws, since every `chromium` spec depends on the `setup` project, and deletes a stale `admin.json`. `assertLocalDatabase` (`tests/e2e/helpers/local-db-guard.ts`) runs again right before the write. Test: `tests/e2e/local-db-guard.spec.ts`, with no server.
- `tests/e2e/authed/admin.authed.spec.ts` skips itself when `admin.json` is missing, checked in its `storageState` fixture because the setup project runs after the spec files load. It is read-only: it never clicks Save, a role control or a delete.

## Live-LLM specs (T-3027)

`tests/e2e/authed/ai-tools.authed.spec.ts` calls the real chat route when `OPENROUTER_API_KEY` (or `ANTHROPIC_API_KEY`) is set, as in CI.

- `skipIfProviderFailed` (`tests/e2e/helpers/live-llm.ts`) skips a test instead of failing it when the stream's `error` part is a provider rate limit, or the provider's error after the AI SDK's retries ("Failed after N attempts. Last error: ... Provider returned error": OpenRouter's upstream 429 on the free models comes back that way).
- A non-retryable error ("with non-retryable error") and every other error still fail.
- The error text reaches the stream only through the route's `onError` (`chatStreamErrorText`), which keeps a provider or retry error's message. Without it AI SDK 6.0.343 sends "An error occurred." for every error, and these tests would fail on a throttled provider instead of skipping. Test: `apps/web/lib/__tests__/chat-error.test.ts`.
- The searchJobs test also skips when the free fallback answered (`streamAiFallback` reads `aiFallback: "free-models"` from the message metadata) without a searchJobs call (`streamToolNames` reads the tool input parts) and with no `error` part (`freeFallbackWithoutToolCall`). That model may ask for a location and a role first, and no `toolChoice` is forced.
- The route sends the fallback metadata on an errored stream too, so the error check keeps every other error on the free models failing.
- The paid model must still call searchJobs.
- Both cases used to fail the test, and CI passed only through retries that spent more free quota.
- `tests/e2e/live-llm-helpers.spec.ts` runs the readers on stream bodies, with no server.
