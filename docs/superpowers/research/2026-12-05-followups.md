# Follow-ups after v0.2.4: research

Date: 2026-12-05, against `develop` at `5084774` (`v0.2.4`, live). Five research passes, each
run in its own subagent and then spot-checked against the code and npm in the main session.
Labels: **measured** (run or read in the source), **inferred** (reasoned from the source),
**guess**. The plan that acts on this is `docs/superpowers/plans/completed/2026-12-05-followups.md`.

## Summary

| Item | Verdict | Why |
| --- | --- | --- |
| Audit advisories | Clear 22 of 33 now (one small commit); zod 4 next | The fix does not need `@opentelemetry/api` 1.10. zod 3 is the only advisory our code reaches. |
| Stopped chat turns not metered | Fix now (about 30 minutes) | The request's abort signal never reaches `streamText`. Nothing is metered while payments are off, so it costs nothing today. |
| Tool model calls not metered | Decide before payments go on | A bigger gap than the stopped turn. Pricing tool calls is a product decision. |
| next-intl `requestLocale` | Fix now (about 20 minutes) | Cheap, and adds the first test of locale selection. |
| Trigger.dev `queue({ concurrencyLimit })` | Defer | Still works in 4.9.3, no removal date, sync is suspended. |
| AI SDK v7 | Not yet | v6 still gets releases (6.0.343 on 2026-12-04). The move rewires Langfuse tracing. |
| Hust to Assay rename | Branding literals soon; identifiers before payments; package scope later or never | `NOTICE` says "Hust" is an Ever Co. trademark not licensed by the AGPL, and the live site still shows it in about 40 hardcoded places. |

## 1. Audit advisories

`pnpm audit` at `5084774`: 33 advisories, 1 critical, 11 high, 21 moderate (measured).

**The `@opentelemetry/api` 1.10 premise was wrong.** `@opentelemetry/sdk-node` 0.220 to 0.223.2
still accept api `>=1.3.0 <1.10.0` and ship patched `core`, `propagator-jaeger` and exporters that no
longer use protobufjs (measured, `npm view`). Only 0.300 and later need api 1.10, and Sentry 10.x
(`@sentry/node`, `@sentry/nextjs`, peer of `@sentry/opentelemetry`) caps api below 1.10, so a move to
1.10 waits for Sentry 11 (measured). The rule "no `pnpm dedupe`" still holds.

| Advisory | Severity | Production? | Reachable? | Fix |
| --- | --- | --- | --- | --- |
| protobufjs 8.0.0 (GHSA-xq3m-2v4x-88gg and 10 more), @protobufjs/utf8 | 1 critical, 4 high, 6 moderate | Yes (server chunks) | Unlikely: needs an untrusted schema (inferred) | `@opentelemetry/sdk-node` `^0.212.0` → `^0.223.2` |
| sdk-node / exporter-prometheus (GHSA-q7rr-3cgh-j5r3) | high | Yes | No: needs `OTEL_METRICS_EXPORTER=prometheus` | same bump |
| propagator-jaeger (GHSA-45rx-2jwx-cxfr) | high | Yes | No: needs jaeger in `OTEL_PROPAGATORS` | same bump |
| @opentelemetry/core baggage (GHSA-8988-4f7v-96qf) | moderate | Yes | Likely when Langfuse keys are set (inferred) | same bump |
| yaml 2.8.2 (GHSA-48c2-rrv3-qjmp) | moderate | Yes | No | same bump |
| zod 3.25.76 (GHSA-mrhx-c7xc-m3w5) | high | Yes | **Yes**: every API schema. zod 3 keeps checking every item after `.max()` fails (200,000 bad items gave 200,001 issues; zod 4.6.7 gave 1, measured) | zod `^4.6.7`; no 3.x fix exists |
| @faker-js/faker 9.9.0 (GHSA-qxc2-j82w-r537) | high | No | No: devDependency of `apps/web`, never imported (measured) | delete it |
| ws 8.21.3 under engine.io-client (GHSA-37g9-w4hg-h9qr) | high | No | Only by a hostile Trigger.dev server | override `engine.io-client>ws` `^8.23.0` |
| baseline-browser-mapping 2.9.19 | moderate | Build | No | override `^2.11.0` |
| postcss-selector-parser 6.0.10 under @tailwindcss/typography | moderate | Build | No | override `^6.1.5` |
| glob 7/10/13, minimatch 9/10 (5 advisories) | moderate | No (Jest, Sentry build plugin) | No | wait: needs glob 14 under Jest 30.2 |
| esbuild 0.18.20 under drizzle-kit | moderate | Migrate image | No | wait for drizzle-kit (0.31.11 is newest) |

Measured in a scratch worktree with the sdk-node bump, the faker removal and the three overrides:
install kept api 1.9.x and Jest 30.2.0, `check-types --force` passed 21 tasks, Jest passed 223
suites, `pnpm build --filter web` passed, the standalone server logged
`[langfuse] OpenTelemetry tracing initialized` and answered requests carrying a 1,500-entry baggage
header, and the audit fell to 11 (zod high plus 10 moderate). Not run: lint, e2e, the Docker images.

With zod `^4.6.7` on top (measured): 10 type errors in 4 places (`SafeParseReturnType` in
`packages/ai/src/structured/contract.ts:38`, `ZodTypeDef` in `apps/web/lib/cron-route.ts`, inference
in `app/api/cron/job-alerts/route.ts` and `app/api/cron/batch-evaluate/route.ts`), and 2 failing tests
in `apps/web/lib/__tests__/user-settings-route.test.ts`. zod 4 fills
`salaryCurrency: z.string().max(10).default("USD").optional()` (`apps/web/lib/api-schemas.ts:209`)
when a PATCH omits it, so the preferences merge would overwrite a saved currency with `USD`. There
are 14 `.default(` uses in `apps/web/lib/api-schemas.ts` and 4 in `packages/ai/src/tools` (plan
review, 2026-12-05).
`better-call` 1.4.6 (from better-auth) already warns that it wants zod 4.

## 2. Stopped chat turns

Root cause (measured): `packages/ai/src/agents/orchestrator.ts` calls `streamText` with no
`abortSignal`, and `apps/web/app/api/ai/chat/route.ts:248-257` does not pass `req.signal`. When the
client goes, Next cancels the response body, which cancels only the tee branch that
`toUIMessageStreamResponse` reads; nothing pulls the other branch, so neither `onFinish` nor
`onAbort` runs. Next 16.4.6 aborts `req.signal` when the response closes early (read in
`next/dist/server/web/spec-extension/adapters/next-request.js:45-55`, not run on a live server).

Prototype with a mock model, `ai` 6.0.343 (measured):

| Setup | Callbacks |
| --- | --- |
| Today | none |
| `abortSignal` | `onAbort` (1 step), then `onFinish` (1 step) |
| `consumeStream()` only | `onFinish` with both steps |

`onFinish` fires after an abort, so metering stays in `onFinish` only. Metering in `onAbort` too
would bill twice.

Choice: abort upstream and meter the finished steps. `consumeStream()` would keep generating up to 5
steps nobody sees and keep running tools the user stopped (`applyJob`, `savePreferences`,
`createAlert`). The in-flight step goes unbilled, in the user's favour, which matches the existing
choice in `orchestrator.ts` for a mid-turn fallback. Persistence is unchanged: the client saves what
it showed.

Same pattern elsewhere (inferred): `recordChatUsage` has one caller, the orchestrator. Tools that
make their own model calls (`evaluateJob`, `draftCoverLetter`, `tailorResume`, `prepInterview`,
`careerAdvisor`, `draftOutreach`, `batchEvaluate`, the CV parser) are never metered. `evaluateJob`'s
`execute` does not forward `execOptions.abortSignal` to `runEvaluateJob`. `.claude/rules/ai-chat.md`
says nothing is metered while payments are off, so none of this costs money today.

## 3. next-intl `requestLocale`

next-intl 4.16.2 installed, 4.16.3 latest. `requestLocale` is deprecated since 4.13.6 (2026-08-10,
amannn/next-intl#2380, "no behavioral change") in favour of `next/root-params`, which needs a
`[locale]` route segment that this app does not have (measured). No removal is scheduled. The app
reads the `NEXT_LOCALE` cookie, so `requestLocale` is always undefined here. The fitting replacement
is the `locale` parameter, the explicit override `getTranslations({ locale })` passes; it type-checks
against 4.16.2 (measured). No test covers `apps/web/i18n/request.ts`: the `web-lib` Jest project
matches only `apps/web/lib/**/*.test.ts`.

## 4. Trigger.dev queue concurrency

`@trigger.dev/sdk` 4.8.10 installed, 4.9.3 latest. `QueueOptions.concurrencyLimit` is
`@deprecated`, "existing queues keep working unchanged", in both (measured). No release note through
4.9.3 gives a removal date. **Five** tasks share `syncJobsQueue`, not three: `sync-jobs`,
`sync-jobs-schedule` and the three full schedules built by `fullSyncSchedule` (measured). An inline
`concurrency: { total: 1 }` caps one task; a named `concurrencyLimit({ name, total: 1 })` is shared
by every task holding it (types, measured). This type-checks against 4.8.10:

```ts
export const syncJobsQueue = queue({ name: SYNC_JOBS_QUEUE });
export const syncJobsLimit = concurrencyLimit({ name: SYNC_JOBS_QUEUE, total: 1 });
// on each of the five tasks: queue: syncJobsQueue, concurrency: syncJobsLimit
```

Enforcement is server-side, and a server older than 4.7.0 accepts the option without enforcing it.
How the existing queue converts on deploy is unknown until a live deploy. Defer: sync CronJobs are
suspended and `SCHEDULER=cron` makes these tasks no-op. The test to update is
`packages/triggers/src/sync-jobs.test.ts:111`.

## 5. AI SDK v7

npm on 2026-12-05 (measured): `latest` 7.1.1, `ai-v6` 6.0.343, published one minute before 7.1.1
on 2026-12-04, so v6 still gets backports. No end-of-support date found. `@openrouter/ai-sdk-provider`
3.x and `@langfuse/vercel-ai-sdk` 6.2 need `ai` 7, so everything moves together.

Checked against the earlier estimate:
- ESM-only does not block Jest (measured): a `require(esm)` shim like `tests/jest/unpdf.cjs` ran
  `streamText` with `MockLanguageModelV3` and a tool call under Jest 30.
- Metering survives (measured on 7.0.188): `onFinish` still fires with `steps`; `onEnd` is the new
  name.
- About 12 code and config files plus 8 manifests and the lockfile. Tool files need nothing.

Ranked risks: Langfuse goes dark without an error (v7 needs a registered integration and changes span
names, so `shouldExportAiSpan` may drop everything); Jest realm split for OTel guard tests; cost
controls (`cache_control` strip, 8,192 output cap, `credit-fallback` middleware spec version) sit on
changed provider code.

Move when any of these happens: no `ai-v6` release for 60 days; an advisory fixed only in 7.x; a
needed model or provider feature only in `@ai-sdk/anthropic` 4 or OpenRouter 3; Langfuse drops the
v6 path. Phases then: Jest shims on v6 first, one bump commit with the codemod, telemetry proven on a
real Langfuse trace, then a BYOK and a platform chat by hand.

## 6. Hust to Assay rename

Measured with `git grep` at `5084774`, lockfile excluded:

| Category | Size | Notes |
| --- | --- | --- |
| Branding literals | ~40 `Hust` literals in ~20 shipped files, 3 hardcoded `hust.so` URLs, 9 `hust.so` env fallbacks, 7 email-template preview URLs, `support@ever.co` in `settings/api-docs/page.tsx` | Includes `public/manifest.json` (`"name": "Hust - AI Job Search Assistant"`), page titles, `api/og`, `openapi-spec.ts`, `auth-errors.ts`, `payments.ts`, `PROVIDER_LABELS.hust` in `packages/plugin/src/index.ts`, Stripe product names, two prompts |
| Runtime identifiers | ~12 | below |
| Package scope `@ever-hust/` | 1,073 mentions in 507 files | invisible to users; turns most upstream ports into ADAPT |
| Legal | `NOTICE`, `LICENSE`, README and docs copyright | keep the Ever Co. LTD copyright and the trademark notice |
| Leave | "Ever Jobs" (AGENTS.md forbids renaming it), `gauzy` | |

The live site already shows "Assay" wherever code reads `APP_NAME` (repo variable
`NEXT_PUBLIC_APP_NAME=Assay`, set 2026-12-04, measured). `NOTICE` lines 12-15 say "Hust" is an
Ever Co. trademark not licensed by the AGPL and a deployment may not present itself as the official
Hust service (measured). Not legal advice.

Identifiers that need a shim or migration (measured locations):
- Model keys `hust:<provider>/<model>` (`packages/plugin/src/index.ts`), stored in
  `users.preferences.aiModel` and credit-transaction rows. `LEGACY_MODEL_KEYS` is the existing alias
  map.
- Stripe lookup keys `hust_credits_*`, `metadata["hust_credits"]`, `HUST_APP_MARKER = { app: "hust" }`
  (`packages/stripe/src/credits-checkout.ts`, `checkout.ts`). Free to rename while payments are off.
- localStorage `hust-hidden-jobs`, `hust-map-visibility` (`apps/web/lib/stores/job-store.ts:34,82`).
- Env var `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED`, read by the Dockerfile, the release workflow, the
  washplant compose file and home-cluster.
- Guest email domain `hust.local`, Redis prefix `everhust:rl:`.
- Leave: DB names, K8s names, OpenBao paths. No work: session cookies, storage buckets, Langfuse
  prompt names, OAuth callbacks.

`fork_paths` in the upstream-review driver maps paths only, and no tracked path contains "hust", so
porting after a content rename needs a content filter (`--port <sha> | sed -f rename.sed`).
Upstream has no commits past the fork point `9e671e8` (measured 2026-12-05).

## Not checked

The live Trigger.dev server and V1 queue conversion; Stop end to end in a browser and the Langfuse
span on abort; the v7 span scope name; lint and e2e after the audit bump; the Docker images after
it; home-cluster manifests; the live DB's stored model keys; the trademark reading.
