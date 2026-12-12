---
paths:
  - "apps/web/app/api/**"
  - "apps/web/lib/api-*.ts"
  - "apps/web/lib/id-param.ts"
  - "apps/web/lib/rate-limit.ts"
  - "apps/web/lib/subscription-gate.ts"
  - "apps/web/lib/get-session-user.ts"
  - "apps/web/app/*/jobs/**"
  - "apps/web/components/shared/rate-limit-interceptor.tsx"
  - "packages/rate-limit/**"
  - "packages/ai/src/rate-limit.ts"
  - "apps/web/lib/client-ip.ts"
---

# API routes

## Every route

- Authenticate a user route with `requireSessionUser()` (`apps/web/lib/get-session-user.ts`). It throws a `NextResponse` on failure. About half the routes use another check instead:
  - By role: `requireRole` (`apps/web/lib/auth-roles.ts`), for `/api/admin/*`. Organization: `requireOrgMember` / `requireOrgRole` (`apps/web/lib/auth-org.ts`). `PATCH /api/admin/users/[userId]/role` answers 409 to setting any role but `user` for a user whose role comes from Pocket ID groups (`roleComesFromPocketId`, `apps/web/lib/role-source.ts`), since their next sign-in would put it back; lowering to `user` is allowed, as an immediate revocation. Test: `apps/web/lib/__tests__/admin-user-role-route.test.ts`.
  - Schedulers: `createCronHandler` (`apps/web/lib/cron-route.ts`) or `verifyCronRequest` (`apps/web/lib/cron-auth.ts`), `CRON_SECRET` compared in constant time, failing closed in production. `POST /api/jobs/sync` uses it through `apps/web/lib/jobs-sync-route.ts`.
  - The public API (`/api/v1/*`): `validateApiKey` (`apps/web/lib/api-key-auth.ts`), else the session.
  - The Stripe webhook: the signature (`constructEvent`). The Gmail OAuth callback: its signed `state`, then `getSessionUser()` must be the same user.
  - Public (some rate limited, some static or env reads): `health`, `docs`, `openapi.json`, `swg`, `config/maps`, `auth-providers`, `auth/[...all]` (BetterAuth), `branding/resolve`, `jobs/[id]`, and `jobs/search` and `jobs/map`, which read the session only when there is one.
  - The inbox routes (`/api/inbox/*` except the cron sync) use `requireNonGuestUser()`, which answers a guest session 403 "Create an account to use the Inbox"; the Gmail OAuth callback checks `isAnonymous` itself and redirects with `google=error`. Why: a guest account costs nothing, so a connected mailbox could send mail or test stolen passwords from throwaway sessions. `DELETE /api/inbox/account` keeps `requireSessionUser()`, so a guest who connected a mailbox before the check, or after `AUTH_GUEST_ENABLED=false`, can still remove the stored password and mail through it. The Inbox page shows a guest only the 403 message, with no Disconnect button, so a guest removes a mailbox through the API alone. Tests: `apps/web/lib/__tests__/inbox-guest-routes.test.ts`, the guest case in `gmail-oauth-callback.test.ts`.
  - A new route that fits none of these is a decision to make, not a default.
- Rate limit with `applyRateLimit(key, tier)` from `apps/web/lib/rate-limit.ts`. Tiers per minute: `authenticated` 100, `public` 20, `publicHighThroughput` 100, `chat` 30, `admin` 60, `adminWrite` 30, `export` 5. Two inbox tiers have longer windows: `inboxSend` 30 an hour (`POST /api/inbox/send`) and `inboxConnect` 5 per 10 minutes (`POST /api/inbox/account`, each try logs in to a mail server with a password). Test: `apps/web/lib/__tests__/rate-limit.test.ts`.
- A public limit keys on `clientIp(req)` (`apps/web/lib/client-ip.ts`), which honours `CLIENT_IP_TRUSTED_PROXIES` and `CLIENT_IP_HEADER`. A route never parses `X-Forwarded-For` itself: the first entry is forgeable. With `CLIENT_IP_TRUSTED_PROXIES` set, `clientIp` and better-auth both resolve the address through `packages/auth/src/client-ip.ts`, which calls better-auth's own `getIPFromHeader`, so the two limiters key on the same address (IPv6 kept to its /64). Without it, a trusted header value that is not exactly one IP address counts as absent (`docs/internal/RATE_LIMITING.md`). Tests: `apps/web/lib/__tests__/client-ip.test.ts`, and the `CLIENT_IP_TRUSTED_PROXIES` cases in `packages/auth/src/auth-options.test.ts` (the same chains through a real better-auth instance).
- Validate the request body with a Zod schema from `apps/web/lib/api-schemas.ts`.
- `POST /api/inbox/send` parses `inboxSendSchema` (`api-schemas.ts`): `to` is one bare address (`mailAddressSchema`: no comma list, no display name, no CR or LF), the subject has no control characters, and the body and HTML have size caps. The client never sends a mail header. A reply sends `replyToMessageId`, and the route loads that row by id and `userId` (400 "That message is not in your inbox" otherwise) and builds In-Reply-To and References from its stored `messageId` and `referencesHeader`: only ids matching `/^<[^<>\s]{1,250}>$/`, never one ending `@assay.invalid>` (the sync's fallback key), the newest 20. The outbound row keeps the parent's `threadKey`, else `resolveThreadKey` (a null key when that throws). Once `sendMail` resolves, the route registers the Sent copy and answers `{ sent: true }` even when the row cannot be stored, logging `[api/inbox/send] sent but not stored:` and the error's code. Why: the mail was gone, and "Failed to send" invited a second send. The composer answers the newest inbound message's Reply-To, else its From (`replyTarget`, `apps/web/lib/inbox-reply.ts`). Why: the route passed the client's `to` and `inReplyTo` to nodemailer, so a connected mailbox could send to a list of recipients and set reply headers from a client string. Tests: `apps/web/lib/__tests__/inbox-send-route.test.ts`, `inbox-reply.test.ts`, the `inboxSendSchema` block in `api-schemas.test.ts`.
- A URL field in a body is `httpUrl` (`api-schemas.ts`): http(s) only, no userinfo, at most 2048 characters. Never `z.string().url()` or `z.url()` alone: zod accepts `javascript:`, `data:` and `file:` URLs, and a stored URL is later rendered as a link or image or fetched. Test: the URL-fields block in `apps/web/lib/__tests__/api-schemas.test.ts`.
- Return errors with `apiBadRequest()` / `apiError()` from `apps/web/lib/api-response.ts`. The Stripe webhook route uses them too.
- Every API response carries `Cache-Control: private, no-cache, no-store, must-revalidate` by default, so sensitive data is never cached.
- Streaming AI routes set `export const maxDuration = 60` for Vercel.

## Ids

- Most table ids are a Postgres `integer` (int4). The exceptions: the BetterAuth tables (`users`, `sessions`, `accounts`, `verifications`) and `stripe_webhook_events` use `text` ids, and `chat_sessions`, `chat_messages` and `agent_instances` use `uuid` (validate those with `z.string().uuid()`, as `api/chat/sessions/[id]/messages/route.ts` does).
- Parse an int4 id from a route segment or query parameter with `parsePositiveIntId` (`apps/web/lib/id-param.ts`). It accepts only `/^[1-9]\d*$/` up to `INT4_MAX` (2147483647) and returns null otherwise. Answer 400 for null before any query.
- An int4 id in a JSON body is `z.number().int().positive().max(INT4_MAX)`.
- Why: a larger id or `1.5` reached Postgres and came back as a 500.
- The page `/jobs/[id]` parses its segment the same way and calls `notFound()` (metadata title "Job Not Found") for null before any query, so `/jobs/1.5`, `/jobs/Infinity`, `/jobs/2147483648` and `/jobs/1e3` get `apps/web/app/(dashboard)/jobs/[id]/not-found.tsx`. Without it they reached Postgres (the jobs error page), and `1e3` opened job 1000.

## Pagination

- `?limit=` and `?offset=` go through `limitQueryParam(fallback, max)` / `offsetQueryParam` (`apps/web/lib/api-schemas.ts`): whole numbers, limit from 1 to the route's max, offset from 0 to `INT4_MAX`, the default when missing, and 400 "Invalid query parameters" otherwise, before any query.
- Routes using them: `GET /api/user/recommended-jobs` (limit 1-100, default 25), `/api/user/funnel/history` (limit 1-365, default 90), `/api/user/applications` (limit 1-100, default 50).
- Never clamp with `Number(raw) || fallback` or leave offset unbounded: `1.5` or `1e19` reached Postgres and came back as a 500.
- `?page=` goes through `pageQueryParam` (whole numbers from 1 to `INT4_MAX`, default 1), because the route queries with OFFSET `(page - 1) * limit`. Routes using it: `GET /api/jobs/search` (400 "Invalid search parameters"), `/api/admin/users` and `/api/admin/jobs` (400 with the issue list). With no upper bound, `?page=1e19` passed `.int()`, the offset left the bigint range and the route answered 500.

## The public jobs API (`/api/v1/jobs`)

- Each job carries `workMode` (`remote`, `hybrid`, `onsite`, `unknown`) from `workModeOf`, beside `isRemote`, which stays exactly `workMode = remote`. `remote=true` still filters on `is_remote`. Both are part of the public contract: add fields, never change what one means. `skills=` matches jobs that list one of the skills or a synonym (`skillAliases`), ignoring case and separators (`Node.js` = `node-js`), through one `jobListsAnySkillKey` probe on `job_search_terms.skill_keys`, or `jobListsAnySkill` on the stored skills of a job without a side row (both in `packages/db/src/skill-sql.ts`). It never matches the posting's text. Test: `apps/web/lib/__tests__/v1-jobs-filters.test.ts`.

## Bodies without a schema

`safeJsonParse` returns `null`, arrays and primitives as valid data. A route that reads fields off the body without a Zod schema checks `isJsonObject` (`apps/web/lib/api-response.ts`) first and answers 400 "Request body must be a JSON object".

## Subscription tiers and the three rate limiters

- Free tier: Sonnet 5.5 by default (Haiku 5.5 is a free-tier pick), 5 searches a day, 1 cover letter a week, 10 job evaluations a day (chat and Best for me automatic evaluation together), a daily message limit. Automatic evaluation also has its own cap for everyone, 20 a day (`checkAutoEvaluationLimit`).
- Pro tier (Stripe): configurable model, unlimited searches, cover letters and messages, job alerts, interview prep, application agent.
- Who gets the Pro tier is one rule, `hasPaidAccess` (`packages/ai/src/payments.ts`): an `active` or `past_due` subscription, or payments off and not a guest. `checkSubscription`, the gated chat tools and the alert sender call it; never compare `subscriptionStatus` inline. One path still does not call it: `packages/triggers/src/work/batch-evaluate.ts` hands the stored status to the model router, so with payments off a user with no subscription is evaluated on the free default (Sonnet 5.5). Test: `packages/ai/src/payments.test.ts`, and each gate's test with the flag off, on, and for a guest.
- Rate limiting is in-memory (per pod) by default. Three limiters, three backends:
  - The per-route API limiter (`apps/web/lib/rate-limit.ts`) is an in-memory sliding window only, not distributed.
  - The daily message cap (`apps/web/lib/subscription-gate.ts`) goes through `@ever-hust/rate-limit`. It is Redis-ready and off unless `RATE_LIMIT_REDIS_URL` is set.
  - The AI search and cover-letter caps (`packages/ai/src/rate-limit.ts`) use Upstash when `UPSTASH_REDIS_REST_URL` is set.
- Full map, enable steps and the deferred Redis migration of the per-route limiter: `docs/internal/RATE_LIMITING.md`.
- The global `RateLimitInterceptor` (`apps/web/components/shared/rate-limit-interceptor.tsx`) patches `window.fetch` and shows a toast on a 429.

## End-to-end specs

- The end-to-end suite usually runs only in CI. Before pushing a change to what a route returns or a page shows, search `tests/e2e/` for that route or text and update the specs in the same commit.
