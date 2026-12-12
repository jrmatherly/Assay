---
paths:
  - "apps/web/.env.example"
  - "apps/web/lib/startup-checks.ts"
  - "apps/web/lib/env.ts"
  - "apps/web/instrumentation.ts"
  - "packages/supabase/src/**"
  - "turbo.json"
---

# Environment, startup and telemetry

- `apps/web/.env.example` lists every environment variable with a description. Copy it to `apps/web/.env.local` to get started. Add new variables to the example file.
- No guard test ties `.env.example` or the docs under `docs/internal/` to the code. `packages/triggers/src/sync-env.test.ts` checks the job sync's settings against `turbo.json`, and `apps/web/lib/__tests__/turbo-env.test.ts` checks the `BETTER_AUTH_*` names only. A new setting is added by hand in three places: `turbo.json` `globalEnv` (lint fails on an unlisted `process.env` read), `.env.example`, and the variable table in `docs/internal/SELF_HOSTING.md`. A build-time `NEXT_PUBLIC_*` setting also needs an `ARG` in `.deploy/web/Dockerfile` and a build-arg in `release-image.yml`, or the image bakes it empty.
- The docs image (`.deploy/docs/`) has its own build-time variables (`DOCS_*`, plus `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_APP_NAME` and `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED`), listed in `docs/internal/SELF_HOSTING.md` under "The docs image". They are not in `.env.example` or `turbo.json`, because the app does not read them.
- `ANTHROPIC_BASE_URL`, `LANGFUSE_BASE_URL`, `OTEL_METRICS_EXPORTER`, `OTEL_LOGS_EXPORTER` and `NODE_EXTRA_CA_CERTS` are read by libraries or by Node, not by this code, so `turbo.json` does not list them. The container runs `node` directly and passes them. Not verified: whether `pnpm dev`, which runs through turbo, passes them.

## Build-time inlining of `NEXT_PUBLIC_*`

- Next.js replaces every literal `process.env.NEXT_PUBLIC_*` with its value at `next build`, in server bundles too. The web image is built without the Supabase ones unless the repository variables for them are set (`docs/internal/SELF_HOSTING.md`). The server gets them at runtime.
- Server code that needs one at runtime reads it as `process.env[name]` where `name` is a function parameter, as `runtimeEnv(name)` does in `packages/supabase/src/server.ts` (`SUPABASE_URL`, else `NEXT_PUBLIC_SUPABASE_URL`) and in `apps/web/proxy.ts`. A module-level constant holding the name is not enough: the compiler folds it into a literal, and a build with the variable set inlined its value into the proxy chunk.
- Test: `packages/supabase/src/server.test.ts` fails if `server.ts` or `storage.ts` reads `process.env.NEXT_PUBLIC_*` directly.
- A browser setting that should change without a rebuild, or must stay out of the public image, is served by a route instead of a `NEXT_PUBLIC_*` variable. The Google Maps browser key and Map ID come from `GOOGLE_MAPS_BROWSER_KEY` and `GOOGLE_MAPS_MAP_ID` through `GET /api/config/maps`, which `useGoogleMaps` fetches once per page. Test: `apps/web/lib/__tests__/maps-config-route.test.ts`.

## Startup checks (`apps/web/lib/startup-checks.ts`)

Run from `apps/web/instrumentation.ts` on server boot.

- Critical vars (`DATABASE_URL`, `BETTER_AUTH_SECRET`): missing ones throw and prevent startup.
- Recommended vars (Stripe, LinkedIn OAuth, Supabase, `NEXT_PUBLIC_APP_URL`): logged as warnings. The LinkedIn ones are not recommended when Pocket ID is configured.
- A warning is logged when `AUTH_EMAIL_PASSWORD_ENABLED=false` and no sign-in provider is configured: nobody can sign in.
- A warning is logged when no email provider is configured (`RESEND_API_KEY`, or `SMTP_HOST`). The server still starts.
- A warning is logged when `EVER_JOBS_API_URL` is unset. The server still starts and the job sync fails at once.
- After the checks, `ensureJobsColumns` and `ensureUserPreferenceKeys` (`packages/db/src/ensure-columns.ts`) each run in their own `try`, so a failed one warns and never skips the other. Test: `apps/web/lib/__tests__/instrumentation.test.ts`.
- A warning is logged in production when neither `CLIENT_IP_HEADER` nor `CLIENT_IP_TRUSTED_PROXIES` is set (rate limits then key on a header any client can set), and when both are set (the header is read first, and a path that does not strip it lets a client pick its bucket). A `CLIENT_IP_HEADER` that is not a valid header name, or a `CLIENT_IP_TRUSTED_PROXIES` entry that is not an IP address or CIDR range, throws and prevents startup: better-auth would only warn and skip the entry. Test: `apps/web/lib/__tests__/startup-checks.test.ts`.
- With `POCKET_ID_ADMIN_GROUPS` or `POCKET_ID_RECRUITER_GROUPS` set, a warning is logged when Pocket ID is not configured, when `POCKET_ID_ADMIN_GROUPS` is empty (no Pocket ID user can be an admin, and the admin page answers 409 to any role for them but `user`), and when `POCKET_ID_SESSION_MAX_HOURS` is not what `getPocketIdSessionMaxHours` reads (it then uses 24). Test: `apps/web/lib/__tests__/startup-checks.test.ts`.
- A warning is logged in production when `POCKET_ID_ISSUER` is set and is not an `https` URL, and when `AUTH_EMAIL_PASSWORD_ENABLED` or `AUTH_GUEST_ENABLED` holds a value that is neither `true` nor `false` (only `false` turns one off). Test: `apps/web/lib/__tests__/startup-checks.test.ts`.
- Optional vars (OpenRouter, Langfuse, Upstash, Trigger.dev): logged as info.
- A warning is logged when neither `OPENROUTER_API_KEY` nor `ANTHROPIC_API_KEY` is set. The server still starts, and chat cannot answer.

## Telemetry

Langfuse tracing is set up in `apps/web/instrumentation.ts` (the Next.js instrumentation hook). OTEL spans from the Vercel AI SDK go to Langfuse when `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` are set.

- Only spans whose instrumentation scope is `ai` (the AI SDK's tracer) are exported: `shouldExportAiSpan` in `apps/web/lib/langfuse-span-filter.ts`. Next.js request spans carry the URL and query string and stay out. A new span source meant for Langfuse must extend that filter. Test: `apps/web/lib/langfuse-span-filter.test.ts` runs the real AI SDK through the real processor.
- Email text never reaches Langfuse (owner's rule, 2026-12-11). The processor is `InboxSafeSpanProcessor` (`apps/web/lib/langfuse-processor.ts`), a `LangfuseSpanProcessor` subclass. A span touches the inbox when its `ai.toolCall.name` is in `INBOX_TOOL_NAMES` (`packages/ai/src/inbox/tool-names.ts`) or its `ai.prompt`, `ai.prompt.messages` or `ai.response.toolCalls` holds `"toolName":"<name>"` for one of them. Such a span marks its trace for 10 minutes, on start and on end, and every span of a marked trace loses its prompt, response, reasoning, provider metadata, tool args and tool result and gets `ai.telemetry.metadata.inboxWithheld` `"true"`; its status message and the `exception.message` and `exception.stacktrace` of its events are withheld too, since a provider error can quote the email. Model, token and timing attributes and `exception.type` stay. Past 5,000 marks only expired ones are dropped, so a mark is never evicted before it expires. Langfuse's `mask` sees only `langfuse.*` attributes, never the AI SDK's `ai.*`, so it cannot do this. The attributes are deleted, never overwritten: Langfuse's media step parses `ai.prompt` as JSON and warns on text. The start mark exists because a tool called in a later turn's first step ends, and is exported, before any span whose end shows the inbox, while the root and step spans hold the history's prompt from the start. A new inbox tool joins `INBOX_TOOL_NAMES`. Known limit: after a page reload the chat restores text only, so the assistant's own earlier summary of an email is ordinary history and is traced with later turns; the email text and the turn that read it are not. Tests: `apps/web/lib/langfuse-processor.test.ts`, and `packages/ai/src/agents/orchestrator-inbox.test.ts`, which fails when the orchestrator's tools matching `/inbox/i` differ from the list.
- The `@langfuse/*` packages are at major 6, which needs Langfuse Cloud or a self-hosted server at 4.59.0 or later. Major 4 sent header names with underscores, which a proxy such as Envoy rejects with 400, and no trace arrived.
- `logOtelErrors()` (`apps/web/lib/otel-error-log.ts`) sets an error-level OpenTelemetry diag logger before the SDK is created, so a rejected export leaves a log line. An `OTEL_LOG_LEVEL` setting replaces it. Test: `apps/web/lib/otel-error-log.test.ts`.
