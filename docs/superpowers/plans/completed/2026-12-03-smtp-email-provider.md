# SMTP Email Provider Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Hust send its seven transactional emails through an SMTP server as an alternative to Resend, chosen by configuration, without changing `packages/email/src/send.ts`.

**Architecture:** `getResend()` in `packages/email/src/index.ts` keeps its name and returns either the Resend client or an SMTP adapter with the same `emails.send` shape. The adapter sends with nodemailer and translates SMTP outcomes into Resend's `{ data, error }` answers, so `send.ts` retries and deduplicates exactly as it does today. A transaction-scoped Postgres advisory lock wraps the job-alert and nudge runs so overlapping runs cannot both send.

**Tech Stack:** TypeScript 5.9, nodemailer 10.6.1, resend 4.x, Drizzle ORM on postgres.js, Jest with ts-jest, pnpm 10.

**Spec:** `docs/superpowers/specs/completed/2026-12-03-smtp-email-provider.md`. Decision ids (D1 to D7) below refer to it.

## Outcome (2026-12-03)

All seven tasks are done, one commit each on `develop`:

| Task | Commit |
| --- | --- |
| 1. Provider resolution | `4ae242e` |
| 2. SMTP config, error classification and adapter | `6b8151e` |
| 3. Adapter against the real nodemailer | `1b297ba` |
| 4. `getResend()` returns the active provider | `5e5de90` |
| 5. Lock overlapping email runs | `e71a768` |
| 6. Configuration checks | `b2f70e6` |
| 7. Docs, rules and the deviation record | `cc801c5` |

Task 7 Step 6 ran against the local Docker stack with a Mailpit container: the welcome, verification
and password reset emails arrived, rendered from the React Email templates.

Where this plan was wrong. The steps below are kept as written, so read them with these corrections:

- **Test commands.** `pnpm test -- --selectProjects <name>` finds no tests and exits 1: the `--`
  reaches Jest, which then reads the flag as a path pattern. Drop the `--`
  (`pnpm test --selectProjects web-lib`, `pnpm test --testPathPatterns smtp`). The
  `-- --testPathPatterns <fragment>` form only appears to work because the fragment still matches as
  a pattern.
- **Task 5 Step 1.** The lock-held test needs the caught value cast to `CronWorkError`. Without it
  `pnpm check-types` fails (TS18046) while Jest passes, because ts-jest runs with `isolatedModules`.
- **Task 6 Step 9.** `pnpm lint` does not cover `tests/e2e`, which has no tsconfig or ESLint config.
  The spec edit there has not been run under Playwright.
- **Task 7 Step 1.** "Every run takes an advisory lock" is false for a nudge run while
  `FOLLOW_UP_NUDGES_ENABLED` is off, and the open duplicate cases are two, not one (spec D5).
  `docs/internal/CRON_ENDPOINTS.md` has the corrected wording.
- **Local time zone.** Four tests in `apps/web/lib/__tests__/format-date.test.ts` fail outside UTC.
  This work did not touch that file. Under `TZ=UTC` the whole suite passes.

## Global Constraints

- Node 26 is required (`engines.node` is `>=26`) and the repo pins no version for the shell, whose default here is Node 24. Prefix every `pnpm` command in this plan with `mise exec node@26.13.1 --`, for example `mise exec node@26.13.1 -- pnpm test`. Check first with `mise exec node@26.13.1 -- node --version` (expected `v26.13.1`).
- pnpm only. Never run `npm install` or `yarn`. Run `pnpm install` once before Task 1 (the checkout has no `node_modules`).
- Do not edit `packages/email/src/send.ts`, `packages/email/src/send.test.ts`, `packages/triggers/src/work/job-alerts.ts` or `packages/triggers/src/work/follow-up-nudges.ts`. Upstream changes them often and this fork ports upstream commits one at a time.
- Do not run `pnpm format`. Match the style around each edit.
- Do not read or edit any `.env` file. New variables go in `apps/web/.env.example`.
- No database schema change and no migration.
- nodemailer stays at `^10.6.1` and `@types/nodemailer` at `^8.0.2`, the versions `apps/web/package.json` pins.
- Before editing a file, read the rule file `AGENTS.md` maps it to under `.claude/rules/` (`auth-guests.md` for `packages/email`, `env-startup.md` for startup checks, `unit-tests.md` for tests and dependency changes, `e2e-tests.md` for `tests/e2e`).
- This repo commits only when the owner asks. Run a task's commit step only if the owner said to commit when starting this plan. Otherwise leave the task's changes uncommitted and report them. Commits go directly on `develop`, one per task, with the message each task gives. Never push.
- Run one Jest project with `pnpm test -- --selectProjects <name>` and one file with `pnpm test -- --testPathPatterns <fragment>`.

## Review Focus

1. `SMTP_PORT` is not a number (`"smtp"`, `""`, `"70000"`). Expected: a clear configuration error at the first send, never a connection attempt to port `NaN`. Test in Task 2.
2. `EMAIL_PROVIDER=smtp` while `RESEND_API_KEY` is also set. Expected: SMTP is used, because the explicit value wins. Test in Task 1.
3. A send has an idempotency key but `SMTP_IDEMPOTENCY_HEADER` is unset. Expected: no header is added and the key appears nowhere in the message. Test in Task 3.
4. An idempotency key that is not safe as a header value (a space, a newline, over 255 characters). Expected: the header is left out and the mail is still sent. Test in Task 2.
5. A server rejects a message with text that happens to contain "idempotent" when no key header was sent. Expected: an ordinary rejection (`smtp_rejected`), never `replayed`. Test in Task 2.

## File Structure

| File | Responsibility |
| --- | --- |
| `packages/email/src/provider.ts` (new) | Decide which provider is active. No imports. |
| `packages/email/src/smtp.ts` (new) | Read SMTP config, classify SMTP errors, build the SMTP adapter. |
| `packages/email/src/index.ts` (modify) | `getResend()` returns the active provider's client. |
| `packages/triggers/src/work/email-run-lock.ts` (new) | Advisory lock around an email run. |
| `apps/web/app/api/cron/job-alerts/route.ts`, `follow-up-nudges/route.ts` (modify) | Wrap the run in the lock. |
| `apps/web/lib/startup-checks.ts`, `apps/web/lib/env.ts`, `apps/web/.env.example` (modify) | Configuration checks and documentation. |

---

### Task 1: Provider resolution

**Files:**
- Create: `packages/email/src/provider.ts`
- Create: `packages/email/src/provider.test.ts`
- Modify: `packages/email/package.json` (the `exports` map)

**Interfaces:**
- Produces: `type EmailProviderId = "resend" | "smtp"` and `resolveEmailProvider(env?: NodeJS.ProcessEnv): EmailProviderId | null`, importable as `@ever-hust/email/provider`.

- [ ] **Step 1: Write the failing tests** in `provider.test.ts`. One `it.each` over this table (spec D2):

```ts
const cases: [Record<string, string | undefined>, "resend" | "smtp" | null][] = [
  [{}, null],
  [{ RESEND_API_KEY: "re_x" }, "resend"],
  [{ SMTP_HOST: "mail.internal" }, "smtp"],
  [{ RESEND_API_KEY: "re_x", SMTP_HOST: "mail.internal" }, "resend"],
  [{ EMAIL_PROVIDER: "smtp", RESEND_API_KEY: "re_x", SMTP_HOST: "mail.internal" }, "smtp"],
  [{ EMAIL_PROVIDER: " SMTP ", SMTP_HOST: "mail.internal" }, "smtp"],
  [{ EMAIL_PROVIDER: "smtp", RESEND_API_KEY: "re_x" }, null],
  [{ EMAIL_PROVIDER: "resend", SMTP_HOST: "mail.internal" }, null],
  [{ EMAIL_PROVIDER: "", SMTP_HOST: "mail.internal" }, "smtp"],
  [{ EMAIL_PROVIDER: "sendgrid", RESEND_API_KEY: "re_x" }, null],
  // A copied .env.example leaves unused variables blank: blank counts as unset.
  [{ RESEND_API_KEY: "", SMTP_HOST: "mail.internal" }, "smtp"],
  [{ RESEND_API_KEY: "  ", SMTP_HOST: "mail.internal" }, "smtp"],
  [{ RESEND_API_KEY: "re_x", SMTP_HOST: " " }, "resend"],
  [{ EMAIL_PROVIDER: "smtp", SMTP_HOST: "" }, null],
];
```

Each case asserts `expect(resolveEmailProvider(env)).toBe(expected)`.

- [ ] **Step 2: Run** `pnpm test -- --testPathPatterns packages/email/src/provider`. Expected: FAIL, cannot find module `./provider`.

- [ ] **Step 3: Implement** `resolveEmailProvider(env: NodeJS.ProcessEnv = process.env): EmailProviderId | null` in `provider.ts`. The file imports nothing, because the startup check loads it at boot. A variable whose value is empty or only whitespace counts as unset.

- [ ] **Step 4: Add the subpath export.** In `packages/email/package.json`, `exports` becomes `{ ".": "./src/index.ts", "./provider": "./src/provider.ts" }`.

- [ ] **Step 5: Run** the same test command. Expected: PASS, 14 cases.

- [ ] **Step 6: Commit**

```bash
git add packages/email/src/provider.ts packages/email/src/provider.test.ts packages/email/package.json
git commit -m "feat(email): resolve the active email provider from the environment"
```

---

### Task 2: SMTP config, error classification and adapter

**Files:**
- Create: `packages/email/src/smtp.ts`
- Create: `packages/email/src/smtp.test.ts`
- Modify: `packages/email/package.json` (dependencies), `pnpm-lock.yaml` (through `pnpm install`)

**Interfaces:**
- Produces:

```ts
export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  auth?: { user: string; pass: string };
  idempotencyHeader?: string;
}
export function readSmtpConfig(env?: NodeJS.ProcessEnv): SmtpConfig;

export interface SmtpSendError {
  name:
    | "invalid_idempotent_request"
    | "concurrent_idempotent_requests"
    | "smtp_deferred"
    | "smtp_rejected"
    | "smtp_unreachable"
    | "smtp_unknown"
    | "smtp_unsupported_field";
  statusCode: 409 | 422 | 503;
  message: string;
}
export function classifySmtpError(err: unknown, keyHeaderSent: boolean): SmtpSendError;

/** The part of the Resend client `send.ts` uses. */
export type EmailClient = { emails: { send: import("resend").Resend["emails"]["send"] } };
export function createSmtpClient(
  config: SmtpConfig,
  createTransport?: typeof import("nodemailer").createTransport,
): EmailClient;

export const SMTP_TIMEOUTS_MS = { connection: 10_000, greeting: 10_000, socket: 30_000 } as const;
```

- [ ] **Step 1: Add the dependency.** In `packages/email/package.json` add `"nodemailer": "^10.6.1"` to `dependencies` and `"@types/nodemailer": "^8.0.2"` to `devDependencies`. Run `pnpm install`. Expected: the lockfile gains entries under `packages/email` only, and no new nodemailer version appears (`grep -c "^  nodemailer@" pnpm-lock.yaml` prints the same count as before).

- [ ] **Step 2: Write the failing tests** in `smtp.test.ts`.

`readSmtpConfig`:

```ts
expect(readSmtpConfig({ SMTP_HOST: "mail.internal" })).toEqual({ host: "mail.internal", port: 587, secure: false });
expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_PORT: "465" })).toMatchObject({ port: 465, secure: true });
expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_PORT: "465", SMTP_SECURE: "false" })).toMatchObject({ secure: false });
expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_SECURE: "true" })).toMatchObject({ port: 587, secure: true });
expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_USER: "u", SMTP_PASSWORD: "p" }).auth).toEqual({ user: "u", pass: "p" });
expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_USER: "u" }).auth).toEqual({ user: "u", pass: "" });
expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_IDEMPOTENCY_HEADER: " Idempotency-Key " }).idempotencyHeader).toBe("Idempotency-Key");
expect(() => readSmtpConfig({})).toThrow("SMTP_HOST");
for (const bad of ["Idempotency Key", "X-Key:", "Clé", "X\nY"]) {
  expect(() => readSmtpConfig({ SMTP_HOST: "h", SMTP_IDEMPOTENCY_HEADER: bad })).toThrow("SMTP_IDEMPOTENCY_HEADER");
}
expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_IDEMPOTENCY_HEADER: "  " }).idempotencyHeader).toBeUndefined();
for (const bad of ["smtp", "70000", "0", "25.5"]) {
  expect(() => readSmtpConfig({ SMTP_HOST: "h", SMTP_PORT: bad })).toThrow("SMTP_PORT");
}
// Blank counts as unset, for every variable (a copied .env.example leaves them blank).
expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_PORT: "", SMTP_SECURE: " ", SMTP_USER: "", SMTP_PASSWORD: "" })).toEqual({ host: "h", port: 587, secure: false });
expect(() => readSmtpConfig({ SMTP_HOST: "  " })).toThrow("SMTP_HOST");
expect(() => readSmtpConfig({ SMTP_HOST: "h", SMTP_SECURE: "yes" })).toThrow("SMTP_SECURE");
```

`SMTP_SECURE` accepts `true` or `false` in any letter case; any other non-blank value throws.

`classifySmtpError`, one `it.each` (spec D4). `r(code, text)` builds `{ responseCode: code, response: text, permanent: code >= 500 && code !== 503 }`:

```ts
const cases: [unknown, boolean, string, number][] = [
  [r(550, "550 5.7.0 This idempotency key has already been used on a request with a different payload."), true, "invalid_idempotent_request", 409],
  [r(451, "451 4.7.0 Another request with the same idempotency key is currently being processed."), true, "concurrent_idempotent_requests", 409],
  [r(550, "550 5.7.0 This idempotency key has already been used"), false, "smtp_rejected", 422],
  [r(451, "451 4.7.0 Another request with the same idempotency key"), false, "smtp_deferred", 503],
  // A reply that mentions idempotency but is not one of the two documented ones is an ordinary reply.
  [r(550, "550 5.7.0 Invalid idempotency key"), true, "smtp_rejected", 422],
  [r(451, "451 4.7.0 Idempotency service unavailable"), true, "smtp_deferred", 503],
  [r(550, "550 5.7.1 Relaying denied"), true, "smtp_rejected", 422],
  [r(535, "535 5.7.8 Authentication failed"), false, "smtp_rejected", 422],
  [r(451, "451 4.3.0 Try again later"), true, "smtp_deferred", 503],
  [r(503, "503 Bad sequence"), false, "smtp_deferred", 503],
  [{ code: "EDNS" }, false, "smtp_unreachable", 503],
  [{ code: "ESOCKET", originalCode: "ECONNREFUSED" }, false, "smtp_unreachable", 503],
  [{ code: "ESOCKET", originalCode: "ENOTFOUND" }, false, "smtp_unreachable", 503],
  [{ code: "ESOCKET", originalCode: "EHOSTUNREACH" }, false, "smtp_unreachable", 503],
  [{ code: "ESOCKET", originalCode: "ENETUNREACH" }, false, "smtp_unreachable", 503],
  [{ code: "ESOCKET", originalCode: "EAI_AGAIN" }, false, "smtp_unreachable", 503],
  [{ code: "ESOCKET", originalCode: "ECONNRESET" }, false, "smtp_unknown", 422],
  [{ code: "ECONNECTION" }, false, "smtp_unknown", 422],
  [{ code: "ETIMEDOUT", timeoutType: "CONNECT_TIMEOUT" }, false, "smtp_unreachable", 503],
  [{ code: "ETIMEDOUT", timeoutType: "GREETING_TIMEOUT" }, false, "smtp_unreachable", 503],
  [{ code: "ETIMEDOUT", timeoutType: "UPGRADE_TIMEOUT" }, false, "smtp_unreachable", 503],
  [{ code: "ETIMEDOUT", timeoutType: "SOCKET_TIMEOUT" }, false, "smtp_unknown", 422],
  [{ code: "ESOCKET" }, false, "smtp_unknown", 422],
  [new Error("boom"), false, "smtp_unknown", 422],
  ["a string", false, "smtp_unknown", 422],
];
```

Each case asserts `name` and `statusCode`. One more assertion: `classifySmtpError(new Error("boom"), false).message` is `"boom"`.

`createSmtpClient` with an injected `createTransport` that returns `{ sendMail: jest.fn() }`:

- The transport options passed to `createTransport` equal `{ host, port, secure, auth, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 30000 }`, and `auth` is absent when the config has none.
- `sendMail` resolves `{ messageId: "<abc@h>" }`: `send(payload)` resolves `{ data: { id: "<abc@h>" }, error: null }`, and `sendMail` was called with `{ from, to, subject, html }` from the payload and no `headers` key.
- With `idempotencyHeader: "Idempotency-Key"` and `send(payload, { idempotencyKey: "job-alert/1/first/1" })`: `sendMail` receives `headers: { "Idempotency-Key": "job-alert/1/first/1" }`.
- With the header configured and each of the keys `"has space"`, `"line\nbreak"`, `"x".repeat(256)`: `sendMail` receives no `headers` key and the send still resolves with `error: null`.
- `sendMail` rejects with `r(451, "451 4.3.0 Try again later")`: `send` resolves `{ data: null, error: { name: "smtp_deferred", statusCode: 503, message: expect.any(String) } }`. It does not reject.
- `sendMail` rejects with the 550 idempotency reply and a key header was sent: `error.name` is `invalid_idempotent_request`. Same rejection with no key passed: `error.name` is `smtp_rejected`.
- `createTransport` is called once across two sends.
- A payload with any key other than `from`, `to`, `subject` and `html` (for example `{ ...payload, text: "hi" }`, and `{ ...payload, react: {} }`): `send` resolves `{ data: null, error: { name: "smtp_unsupported_field", statusCode: 422, message: expect.stringContaining("text") } }` and `sendMail` is not called. `send.ts` passes only those four today. If an upstream port adds a field, this fails loudly instead of sending a partial email.

- [ ] **Step 3: Run** `pnpm test -- --testPathPatterns packages/email/src/smtp.test`. Expected: FAIL, cannot find module `./smtp`.

- [ ] **Step 4: Implement `smtp.ts`** to the signatures above.

Import nodemailer the way `apps/web/lib/mail.ts` does (`import nodemailer from "nodemailer"`), and default the `createTransport` parameter lazily (`createTransport ?? nodemailer.createTransport`) so a test that injects one never touches the real module. Every variable's value is trimmed, and a blank one counts as unset. A reply is an idempotency reply only when a key header was sent, its text matches `/idempoten/i`, and it also matches the documented wording: `/already been used/i` with `permanent: true` for `invalid_idempotent_request`, `/being processed/i` with `permanent: false` for `concurrent_idempotent_requests`. A key is header-safe when it matches `/^[\x21-\x7e]{1,255}$/`. A header name is valid when, after trimming, it matches `/^[A-Za-z0-9-]+$/`; a blank value means no header. Jest compiles this import without `esModuleInterop`, so under test the default import is `undefined` unless the test mocks the module as Task 3 does: never touch `nodemailer` at module load. The returned `send` is typed with a cast to Resend's `send` type; only the fields `send.ts` reads (`data.id`, `error.name`, `error.statusCode`, `error.message`) carry meaning.

- [ ] **Step 5: Run** the same test command. Expected: PASS.

- [ ] **Step 6: Type-check** with `pnpm --filter @ever-hust/email check-types`. Expected: exit 0.

- [ ] **Step 7: Commit**

```bash
git add packages/email/package.json packages/email/src/smtp.ts packages/email/src/smtp.test.ts pnpm-lock.yaml
git commit -m "feat(email): SMTP adapter that answers in the Resend client's shape"
```

---

### Task 3: Prove the adapter against the real nodemailer

**Files:**
- Create: `packages/email/src/smtp-sink.test.ts`

**Interfaces:**
- Consumes: `createSmtpClient`, `SmtpConfig` from Task 2.

This test guards the assumption in spec D4 that the installed nodemailer sets `responseCode`, `permanent` and `code` as the classifier expects. A nodemailer bump must keep it passing.

- [ ] **Step 1: Write the test.** Build a local SMTP sink the way `apps/web/lib/__tests__/mail-smtp-sink.test.ts` does (a `node:net` server on `127.0.0.1`, port 0, no STARTTLS, every session kept), with one addition: `startSink({ dataReply })` sets the line sent after the final `.` of `DATA` (default `"250 2.0.0 queued"`). Load the real module with the same line that file uses:

```ts
jest.mock("nodemailer", () => ({ __esModule: true, default: jest.requireActual("nodemailer") }));
```

Cases, each against `createSmtpClient({ host: "127.0.0.1", port: sink.port, secure: false, ...extra })` and the payload `{ from: "alerts@hust.test", to: "user@example.test", subject: "S", html: "<p>hi</p>" }`:

| Sink | Config and call | Assertions |
| --- | --- | --- |
| default | no header, `send(payload)` | `error` is `null`; `data.id` matches `/^<.+@.+>$/`; the session's `mailFrom` contains `alerts@hust.test` and `rcptTo` contains `user@example.test` |
| default | `idempotencyHeader: "Idempotency-Key"`, key `"job-alert/1/first/1"` | the session's `data` contains the line `Idempotency-Key: job-alert/1/first/1` |
| default | no header configured, key `"job-alert/1/first/1"` | the session's `data` does not contain `job-alert/1/first/1` |
| `dataReply: "550 5.7.0 This idempotency key has already been used on a request with a different payload."` | header configured, key passed | `error.name` is `invalid_idempotent_request`, `error.statusCode` is 409 |
| `dataReply: "451 4.7.0 Another request with the same idempotency key is currently being processed."` | header configured, key passed | `error.name` is `concurrent_idempotent_requests` |
| `dataReply: "550 5.7.1 Relaying denied"` | no header | `error.name` is `smtp_rejected`, `error.statusCode` is 422 |
| `dataReply: "451 4.3.0 Try again later"` | no header | `error.name` is `smtp_deferred`, `error.statusCode` is 503 |
| sink closed before the send | no header | `error.name` is `smtp_unreachable`, `error.statusCode` is 503 |
| sink destroys the socket when it receives the final `.` of `DATA`, without replying | no header | `error.name` is `smtp_unknown`, `error.statusCode` is 422 |

Close every sink and its sockets in `afterEach`.

- [ ] **Step 2: Run** `pnpm test -- --testPathPatterns packages/email/src/smtp-sink`. Expected: PASS, 9 tests. The last case is the one that matters most: a connection lost after the message was sent must never be retried. A failure here means the classifier in Task 2 does not match what nodemailer 10.6.1 emits: fix `classifySmtpError` and its unit table together, not the assertions.

- [ ] **Step 3: Commit**

```bash
git add packages/email/src/smtp-sink.test.ts
git commit -m "test(email): run the SMTP adapter against the real nodemailer and a local sink"
```

---

### Task 4: Route `getResend()` to the active provider

**Files:**
- Modify: `packages/email/src/index.ts:1-18`
- Create: `packages/email/src/index.test.ts`

**Interfaces:**
- Consumes: `resolveEmailProvider` (Task 1), `createSmtpClient`, `readSmtpConfig`, `EmailClient` (Task 2).
- Produces: `getResend(): EmailClient` (same name, wider return type), plus re-exports `resolveEmailProvider` and `type EmailProviderId` from the package index.

- [ ] **Step 1: Write the failing tests** in `index.test.ts`. Mock `resend` (`jest.mock("resend", () => ({ Resend: jest.fn(() => ({ emails: { send: jest.fn() } })) }))`) and `./smtp` (keep `readSmtpConfig` real, replace `createSmtpClient` with a `jest.fn` returning a marker object). Each test sets `process.env`, calls `jest.resetModules()` and imports `./index` fresh, because the client is cached per module.

- `RESEND_API_KEY` set: `getResend()` returns the mocked Resend instance, and `Resend` was constructed with the key.
- `SMTP_HOST=mail.internal` only: `getResend()` returns the marker, and `createSmtpClient` received `{ host: "mail.internal", port: 587, secure: false }`.
- `EMAIL_PROVIDER=smtp`, both configured: returns the marker.
- Nothing configured: `getResend()` throws an error whose message is exactly `No email provider is configured (set RESEND_API_KEY, or SMTP_HOST). Email sending is unavailable.`
- Two calls return the same object and build the client once.

In `beforeEach`, delete `EMAIL_PROVIDER`, `RESEND_API_KEY` and every `SMTP_*` variable from `process.env`, so a developer's shell cannot change the result. Restore `process.env` in `afterEach`.

- [ ] **Step 2: Run** `pnpm test -- --testPathPatterns packages/email/src/index.test`. Expected: FAIL (the SMTP cases get the "RESEND_API_KEY environment variable is not configured" error).

- [ ] **Step 3: Change `getResend()`** to return `EmailClient`, chosen by `resolveEmailProvider()`, cached in the existing module variable. Replace its doc comment with:

```ts
/**
 * The client every send in `send.ts` uses. Despite the name it is the ACTIVE provider's client:
 * Resend, or the SMTP adapter (`./smtp`), which answers in the same `{ data, error }` shape. The
 * name is kept so `send.ts` matches upstream line for line (see docs/upstream-review/deviations.md).
 * Lazy, so importing this module never throws during a build.
 */
```

Add `export { resolveEmailProvider, type EmailProviderId } from "./provider";` to the index.

- [ ] **Step 4: Run** `pnpm test -- --selectProjects email`. Expected: PASS for `index.test`, `provider.test`, `smtp.test`, `smtp-sink.test` and the untouched `send.test`.

- [ ] **Step 5: Type-check** with `pnpm check-types`. Expected: exit 0. `send.ts` derives its types from `ReturnType<typeof getResend>`, so a wrong `EmailClient` shape fails here.

- [ ] **Step 6: Confirm the frozen files are untouched.** Run `git status --short packages/email/src/send.ts packages/email/src/send.test.ts`. Expected: no output.

- [ ] **Step 7: Commit**

```bash
git add packages/email/src/index.ts packages/email/src/index.test.ts
git commit -m "feat(email): send through SMTP when it is the configured provider"
```

---

### Task 5: Lock overlapping email runs

**Files:**
- Create: `packages/triggers/src/work/email-run-lock.ts`
- Create: `packages/triggers/src/work/email-run-lock.test.ts`
- Modify: `packages/triggers/src/work/index.ts` (one export line)
- Modify: `apps/web/app/api/cron/job-alerts/route.ts`, `apps/web/app/api/cron/follow-up-nudges/route.ts`
- Modify: `apps/web/lib/__tests__/cron-routes.test.ts`, `packages/triggers/src/work/index.test.ts`

**Interfaces:**
- Consumes: `CronWorkError` from `./errors`, the default `db` from `@ever-hust/db` (import it as `funnel-snapshots.ts` does), `type AlertFrequency` from `./job-alerts`, `resolveFollowUpNudgesEnabled` (already exported from `@ever-hust/triggers/work`).
- Produces:

```ts
export type EmailRunLockName = `job-alerts/${AlertFrequency}` | "follow-up-nudges";
export function emailRunLockSql(names: readonly EmailRunLockName[]): SQL;
export function withEmailRunLock<T>(
  names: readonly EmailRunLockName[],
  work: () => Promise<T>,
  database?: Pick<typeof db, "transaction">,
): Promise<T>;
```

Why one lock per frequency and not one for all job alerts: `daily-job-alerts` (`0 8 * * *`, daily and twice_daily) and `weekly-job-alerts` (`0 8 * * 1`) both POST `/api/cron/job-alerts` at 08:00 every Monday (`packages/triggers/src/send-job-alerts.ts`). Trigger retries a non-2xx three times about 1 s and 2 s apart (`trigger.config.ts`), far less than a run takes, so a single shared lock would fail the weekly run every Monday. `processAlerts` reads only alerts of its own frequency, so runs of different frequencies never touch the same rows.

- [ ] **Step 1: Write the failing tests** in `email-run-lock.test.ts`. Use a fake database: `transaction(fn)` calls `fn({ execute })`, where `execute` records the statement and returns `[{ locked }]`. Render a statement with `new PgDialect().sqlToQuery(...)`, as `packages/triggers/src/work/funnel-and-batch.test.ts` does, and read both `.sql` and `.params`.

- Lock free (`locked: true`): `withEmailRunLock(["job-alerts/daily"], work, fake)` resolves with the value `work` returned, `work` ran once, and exactly one statement was executed before it.
- That statement's `.sql` contains `set_config('idle_in_transaction_session_timeout', '0', true)` and `pg_try_advisory_xact_lock(hashtext('ever-hust'), hashtext($1::text))`, and its `.params` equal `["email-run/job-alerts/daily"]`.
- `emailRunLockSql(["job-alerts/twice_daily", "job-alerts/daily", "job-alerts/daily"])` has `.params` equal to `["email-run/job-alerts/daily", "email-run/job-alerts/twice_daily"]` (sorted, no repeats) and its `.sql` contains `pg_try_advisory_xact_lock` exactly twice.
- `emailRunLockSql(["job-alerts/weekly"])` and `emailRunLockSql(["job-alerts/daily", "job-alerts/twice_daily"])` share no parameter. This is the Monday 08:00 case.
- `emailRunLockSql(["follow-up-nudges"])` has `.params` equal to `["email-run/follow-up-nudges"]`.
- Lock held (`locked: false`): `withEmailRunLock(["job-alerts/daily", "job-alerts/twice_daily"], work, fake)` rejects with an error whose `cronStatus` is `409`, whose `cronDetails` equals `{ skipped: "locked" }` and whose message is `Another email run is in progress (advisory lock held: job-alerts/daily, job-alerts/twice_daily); nothing was sent.` `work` was never called.
- `work` rejects with `new Error("x")`: the call rejects with that same error object.
- `withEmailRunLock([], work, fake)` rejects with the message `withEmailRunLock needs at least one lock name`, and neither `transaction` nor `work` was called.

- [ ] **Step 2: Run** `pnpm test -- --testPathPatterns email-run-lock`. Expected: FAIL, cannot find module.

- [ ] **Step 3: Implement `email-run-lock.ts`.** One statement sets the timeout and tries every lock. Each name is a bound parameter:

```ts
const locks = keys.map((key) => sql`pg_try_advisory_xact_lock(hashtext('ever-hust'), hashtext(${key}::text))`);
sql`select set_config('idle_in_transaction_session_timeout', '0', true), (${sql.join(locks, sql` and `)}) as locked`
```

`keys` is the names with the `email-run/` prefix, de-duplicated and sorted. Sorting gives every run the same order, so two runs that share names cannot deadlock. A lock taken before another one fails is released when the transaction rolls back. `withEmailRunLock` runs `work()` inside `database.transaction`, so the locks are held until `work` settles and are released on commit or rollback. Read `locked` from the first row whether the driver returns an array or `{ rows }` (`funnel-snapshots.ts` has the same check in its private `lockAcquired`; copy the four lines, do not export from that file).

- [ ] **Step 4: Export** from `packages/triggers/src/work/index.ts`: `export { withEmailRunLock, emailRunLockSql, type EmailRunLockName } from "./email-run-lock";`

- [ ] **Step 5: Wrap both routes.** Import `withEmailRunLock` (and, for nudges, `resolveFollowUpNudgesEnabled`) from `@ever-hust/triggers/work`.

In `job-alerts/route.ts` the handler becomes:

```ts
(body) =>
  withEmailRunLock(
    body.frequencies.map((frequency) => `job-alerts/${frequency}` as const),
    () => runJobAlerts(body.frequencies, { windowEnd: body.windowEnd }),
  ),
```

In `follow-up-nudges/route.ts` it becomes:

```ts
() =>
  resolveFollowUpNudgesEnabled()
    ? withEmailRunLock(["follow-up-nudges"], () => runFollowUpNudges())
    : runFollowUpNudges(),
```

The nudge route checks the switch first because a disabled run is documented to make no database query (`follow-up-nudges.ts`, the comment on `runFollowUpNudges`), and taking the lock opens a transaction.

Add one sentence to each route's doc comment: `A run that finds another run of the same kind in progress answers 409 and sends nothing.`

- [ ] **Step 6: Update the two existing tests the change reaches.**

`apps/web/lib/__tests__/cron-routes.test.ts` replaces `@ever-hust/triggers/work` with a factory that lists each export (line 8 on). Without entries for the two functions the routes now import, they would call `undefined`. Add to the factory:

```ts
    withEmailRunLock: jest.fn((_names: string[], work: () => Promise<unknown>) => work()),
    resolveFollowUpNudgesEnabled: jest.fn(() => true),
```

Import both beside `runJobAlerts` and add:

- After a successful job-alerts POST with `frequencies: ["daily", "twice_daily"]`: `expect(withEmailRunLock).toHaveBeenCalledWith(["job-alerts/daily", "job-alerts/twice_daily"], expect.any(Function))`.
- After a successful follow-up-nudges POST: `expect(withEmailRunLock).toHaveBeenCalledWith(["follow-up-nudges"], expect.any(Function))`.
- With `mocked(resolveFollowUpNudgesEnabled).mockReturnValueOnce(false)`: a follow-up-nudges POST calls `runFollowUpNudges` once and never calls `withEmailRunLock`.
- With `mocked(withEmailRunLock).mockRejectedValueOnce(new CronWorkError("locked", { skipped: "locked" }, 409))`: the job-alerts route answers status 409 and `runJobAlerts` is not called.

`packages/triggers/src/work/index.test.ts` checks that each listed export is a function: add `"withEmailRunLock"` to its name list.

- [ ] **Step 7: Run** `pnpm test -- --selectProjects triggers` and `pnpm test -- --testPathPatterns cron-routes`. Expected: PASS.

- [ ] **Step 8: Type-check** with `pnpm check-types`. Expected: exit 0.

- [ ] **Step 9: Commit**

```bash
git add packages/triggers/src/work/email-run-lock.ts packages/triggers/src/work/email-run-lock.test.ts packages/triggers/src/work/index.ts packages/triggers/src/work/index.test.ts apps/web/app/api/cron/job-alerts/route.ts apps/web/app/api/cron/follow-up-nudges/route.ts apps/web/lib/__tests__/cron-routes.test.ts
git commit -m "feat(triggers): one run per alert frequency and one nudge run at a time, by advisory lock"
```

---

### Task 6: Configuration checks

**Files:**
- Modify: `apps/web/lib/startup-checks.ts` (the `RECOMMENDED_ENV_VARS` list near line 34, and `runStartupChecks`)
- Modify: `apps/web/lib/__tests__/startup-checks.test.ts`
- Modify: `apps/web/lib/env.ts:92-94`, `apps/web/lib/__tests__/env.test.ts:99-111`
- Modify: `apps/web/.env.example:269-277`
- Modify: `tests/e2e/authed/organizations.authed.spec.ts:86-87`

**Interfaces:**
- Consumes: `resolveEmailProvider` from `@ever-hust/email/provider` (Task 1).

- [ ] **Step 1: Write the failing startup-check tests.** In `startup-checks.test.ts`, beside the AI-provider warning tests, add three. Each first deletes `EMAIL_PROVIDER`, `RESEND_API_KEY` and every `SMTP_*` variable from `process.env` (a developer's shell may export them), sets the minimal critical variables the file's helper sets, then:

- Neither `RESEND_API_KEY` nor `SMTP_HOST`: a `console.warn` call contains `No email provider is configured (set RESEND_API_KEY, or SMTP_HOST). Transactional emails will not be sent.`
- Only `SMTP_HOST=mail.internal`: no `console.warn` call contains `email provider`, and none contains `RESEND_API_KEY`.
- `EMAIL_PROVIDER=smtp` with only `RESEND_API_KEY` set: the warning appears.

- [ ] **Step 2: Run** `pnpm test -- --testPathPatterns startup-checks`. Expected: the three new tests FAIL.

- [ ] **Step 3: Change `startup-checks.ts`.** Remove the `RESEND_API_KEY` entry from `RECOMMENDED_ENV_VARS`. Add `validateEmailProvider()` next to `validateAiProvider()`, in the same style, warning with `${LOG_PREFIX} WARNING: No email provider is configured (set RESEND_API_KEY, or SMTP_HOST). Transactional emails will not be sent.` when `resolveEmailProvider()` is `null`. Call it from `runStartupChecks` right after `validateAiProvider()`. Import from `@ever-hust/email/provider`, not the package index, so boot does not load the templates.

- [ ] **Step 4: Run** `pnpm test -- --testPathPatterns startup-checks`. Expected: PASS, with no existing test changed. The only existing mention of `RESEND_API_KEY` in that file is line 201, which sets it so that nothing warns, and that still holds.

- [ ] **Step 5: Relax `env.ts`.** `RESEND_API_KEY` becomes `optional("RESEND_API_KEY")`, and the comment above it becomes `// Email: Resend, or SMTP (see .env.example). Neither is required to boot.` In `env.test.ts`, the test "throws when RESEND_API_KEY is missing in production" becomes "does not throw when RESEND_API_KEY is missing in production" and asserts `env.RESEND_API_KEY` is `undefined`.

- [ ] **Step 6: Run** `pnpm test -- --testPathPatterns "lib/__tests__/env"`. Expected: PASS.

- [ ] **Step 7: Document the variables.** Replace the Resend block of `apps/web/.env.example` with:

```bash
# -----------------------------------------------------------------------------
# Transactional email: Resend, or any SMTP server
# One provider is active. Without one, sign-up verification, password reset and
# alert emails are not sent.
# -----------------------------------------------------------------------------

# [OPTIONAL] "resend" or "smtp". Unset: Resend when RESEND_API_KEY is set,
# otherwise SMTP when SMTP_HOST is set.
EMAIL_PROVIDER=

# [RESEND] API key (starts with "re_"). Leave empty when you use SMTP: with
# EMAIL_PROVIDER unset, any value here selects Resend.
RESEND_API_KEY=

# [SMTP] Server. An internal host name is fine (for example a mail catcher).
SMTP_HOST=
# [SMTP] Port. Default 587. Port 465 turns SMTP_SECURE on by default.
SMTP_PORT=587
# [SMTP] true = TLS from the first byte (port 465). false = STARTTLS when offered.
SMTP_SECURE=
# [SMTP] Login. Leave both empty for a server that needs none.
SMTP_USER=
SMTP_PASSWORD=
# [SMTP] Header that carries the idempotency key, for a relay that deduplicates
# on one: "Resend-Idempotency-Key" (Resend SMTP) or "Idempotency-Key" (Lettermint).
# Without it a retried job alert or nudge can arrive twice.
SMTP_IDEMPOTENCY_HEADER=

# [OPTIONAL] Sender address (defaults to "alerts@hust.so"). With SMTP, set an
# address your server accepts.
EMAIL_FROM=alerts@hust.so
```

`apps/web/.env.example` is the one `.env` file an agent may edit.

- [ ] **Step 8: Fix the e2e skip.** In `organizations.authed.spec.ts` the two lines become:

```ts
    // CI runs without an email provider, so the send fails and the page must hand over the link.
    test.skip(!!process.env.RESEND_API_KEY || !!process.env.SMTP_HOST, "an email provider is configured: the email is sent instead");
```

- [ ] **Step 9: Run** `pnpm test -- --selectProjects web-lib` and `pnpm lint`. Expected: both pass.

- [ ] **Step 10: Commit**

```bash
git add apps/web/lib/startup-checks.ts apps/web/lib/__tests__/startup-checks.test.ts apps/web/lib/env.ts apps/web/lib/__tests__/env.test.ts apps/web/.env.example tests/e2e/authed/organizations.authed.spec.ts
git commit -m "feat(web): accept SMTP as the email provider in startup and env checks"
```

---

### Task 7: Docs, rules and the deviation record

**Files:**
- Modify: `docs/internal/CRON_ENDPOINTS.md` (the section "Emails: at least once, deduplicated by Resend", line 171 on)
- Modify: `.claude/rules/auth-guests.md:34`, `.claude/rules/referrals-organizations.md` (the first bullet under "Organization invitations")
- Modify: `.claude/rules/env-startup.md` (the "Startup checks" list), `.claude/rules/unit-tests.md` (the "Guards a bump must pass" list)- Modify: `docs/upstream-review/deviations.md` (one table row)
- Modify: `CLAUDE.md` (the "Stack" line that names Resend)
- Modify: `README.md:233` (the Email row of the environment table)

- [ ] **Step 1: `CRON_ENDPOINTS.md`.** Rename the section to "Emails: at least once, deduplicated by the provider". After its first paragraph add a subsection "With SMTP" that states, in this order: (a) every run takes an advisory lock, so a second job-alert or nudge run answers 409 and sends nothing, with Resend too; (b) with `SMTP_IDEMPOTENCY_HEADER` set and a relay that honors it, repeats collapse as they do with Resend; (c) without that, a crash or a failed database write between an accepted send and recording it makes the next run send that one email again; (d) inside one send, SMTP is retried only when the server certainly did not accept the message. In "What each failure does", the bullet "Two attempts of one run overlap" gains the sentences: `Since the run lock, the second attempt answers 409 before it sends anything. Trigger's three attempts are about 1 s and 2 s apart, so the run usually shows FAILED while the first attempt finishes the work.` Rewrite the bullet "Two different runs overlap" (line 372 on) to say: runs of different frequencies hold different locks and never block each other (the daily and weekly schedules both fire at 08:00 on Mondays); a run that overlaps another run of the same frequency (a manual `send-job-alerts` during a scheduled one) answers 409 and sends nothing, so it has to be started again once the first has finished; before the lock both sent, and the user got two emails.

- [ ] **Step 2: Rules.** `auth-guests.md:34` ends "Sent through the configured provider: Resend, or SMTP (`packages/email/src/smtp.ts`)." Under "Dependency bumps" change the lead-in "must pass both" to "must pass all three" and add a third bullet: `packages/email/src/smtp-sink.test.ts` runs the SMTP adapter with the real nodemailer against a local sink. In `.claude/rules/unit-tests.md`, under "Guards a bump must pass", the bullet that names `better-auth-contract.test.ts` and `mail-smtp-sink.test.ts` also names `packages/email/src/smtp-sink.test.ts`, and "must pass both" becomes "must pass all three". In `referrals-organizations.md`, "(Resend idempotency key `org-invitation/<id>/<createdAt ms>`)" becomes "(idempotency key `org-invitation/<id>/<createdAt ms>`, which Resend honors and SMTP passes on only when `SMTP_IDEMPOTENCY_HEADER` is set)". In `env-startup.md`, drop Resend from the "Recommended vars" bullet and add: "A warning is logged when no email provider is configured (`RESEND_API_KEY`, or `SMTP_HOST`). The server still starts."

- [ ] **Step 3: `deviations.md`.** Add this row to the table:

```markdown
| Transactional email goes through Resend only | SMTP is a second provider (`EMAIL_PROVIDER`, `SMTP_*`). `getResend()` in `packages/email/src/index.ts` returns the active provider's client, so `send.ts` is unchanged. The job-alert and nudge cron routes wrap their run in `withEmailRunLock`. `packages/email` depends on nodemailer | 2026-12-03 | ADAPT a change to `packages/email/src/index.ts` or to the two cron routes by hand, keeping the provider switch and the lock. A change to `send.ts` applies as is unless it passes a new field to `emails.send` (anything beyond `from`, `to`, `subject`, `html`): then extend `packages/email/src/smtp.ts`, which refuses unknown fields. A new email must go through `getResend()`. Expect `pnpm-lock.yaml` hunks to need a re-run of `pnpm install`. | `docs/superpowers/specs/completed/2026-12-03-smtp-email-provider.md` |
```

- [ ] **Step 4: `CLAUDE.md`.** "Stripe subscriptions, Resend with React Email, Trigger.dev scheduled tasks" becomes "Stripe subscriptions, React Email sent through Resend or SMTP, Trigger.dev scheduled tasks".

In `README.md`, the Email row's variable cell becomes `` `RESEND_API_KEY`, or `SMTP_HOST` (see `.env.example`) `` and its last cell stays as it is.

- [ ] **Step 5: Run the doc guards and the whole suite.** `pnpm test -- --testPathPatterns repo-docs`, then `pnpm test`, `pnpm lint` and `pnpm check-types`. Expected: all pass.

- [ ] **Step 5b: Build the app.** `pnpm build`. Expected: exit 0. This is the only check that Next bundles `packages/email` with its new `nodemailer` import (`apps/web` already bundles nodemailer for `lib/mail.ts`, so a failure here would be about the package boundary, not the library). If the build stops on a missing environment variable unrelated to email, say which one and report this step as not completed.

- [ ] **Step 6: Try it against a real server.** With the owner's go-ahead, start a local mail catcher on the Docker network, ask the owner to set `EMAIL_PROVIDER=smtp`, `SMTP_HOST` and `SMTP_PORT` in the stack's environment file, rebuild, and request a password reset on the login page. Expected: the reset email shows in the catcher, rendered from the React Email template. Report the result. If no catcher is available, say this step was not run.

- [ ] **Step 7: Commit**

```bash
git add docs/internal/CRON_ENDPOINTS.md .claude/rules/auth-guests.md .claude/rules/referrals-organizations.md .claude/rules/env-startup.md .claude/rules/unit-tests.md docs/upstream-review/deviations.md CLAUDE.md README.md
git commit -m "docs(fork): record SMTP as an email provider and what it guarantees"
```
