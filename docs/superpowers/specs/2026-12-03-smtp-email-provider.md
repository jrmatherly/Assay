# SMTP as a second email provider

Date: 2026-12-03. Status: implemented on 2026-12-03 (commits `4ae242e` to `cc801c5` on `develop`).
Fork-only (not in upstream `ever-co/ever-hust`).

## Goal

Hust sends its own emails through Resend only. A self-hosted install without a Resend account cannot
verify sign-ups, reset passwords or send alerts. This adds SMTP as a second provider, chosen by
configuration, without weakening what the Resend path guarantees today.

Not in scope: the user's own mailbox (`apps/web/lib/mail.ts`, the Inbox feature), which already
uses SMTP and stays as it is.

## Current state (verified in code on 2026-12-03)

- Seven emails, all sent from `packages/email/src/send.ts`: verification, password reset, welcome,
  subscription confirmed, organization invitation, job alert, follow-up nudge.
- Every send goes through `getResend().emails.send(...)` (`packages/email/src/index.ts`). Four call
  it directly. Three (job alert, nudge, invitation) go through `sendOnce` with an idempotency key.
- `send.ts` reads Resend's answer as `{ data, error }`. It retries on `error.statusCode` 429, 500,
  502, 503 or 504. With a key, `error.name` `invalid_idempotent_request` becomes
  `{ deduplicated: true, reason: "replayed" }` and `concurrent_idempotent_requests` becomes
  `reason: "in_flight"`.
- Job alerts and nudges send first and record afterwards (`packages/triggers/src/work/job-alerts.ts`,
  `follow-up-nudges.ts`, `docs/internal/CRON_ENDPOINTS.md`). Resend's key makes a repeat harmless.
- The notification plugin registry (`packages/notifications`, `packages/plugins/notify-*`) has no
  callers: `notify()` is never called and `apps/web/lib/novu.ts` is never imported.
- `nodemailer` 10.6.1 is installed in `apps/web` only. `packages/email` does not depend on it.
- `apps/web/lib/env.ts` requires `RESEND_API_KEY` in production but nothing imports that module.
  `apps/web/lib/startup-checks.ts` warns when `RESEND_API_KEY` is missing.

## Decisions

### D1. The provider lives in `packages/email`, behind the existing `getResend()` call

`getResend()` keeps its name and returns an object with the same `emails.send` shape. When the
provider is SMTP it returns an adapter that sends with nodemailer and answers in Resend's
`{ data, error }` shape.

Why: `send.ts` is the file upstream changes most in this area (17 commits, 4 in the last 90 days).
With the adapter, `send.ts` and `send.test.ts` do not change at all, so upstream ports keep
applying. The cost is a name that no longer says everything: `getResend()` may return the SMTP
adapter. A comment on the function and a row in `docs/upstream-review/deviations.md` record that.

Rejected: an SMTP plugin in the notification registry. Nothing calls the registry, and its
`NotificationSendResult` cannot carry an idempotency key or a "replayed" or "in flight" answer.

### D2. Provider selection

`resolveEmailProvider(env)` returns `"resend"`, `"smtp"` or `null`:

| `EMAIL_PROVIDER` | Result |
| --- | --- |
| `resend` | `"resend"` when `RESEND_API_KEY` is set, else `null` |
| `smtp` | `"smtp"` when `SMTP_HOST` is set, else `null` |
| unset or empty | `"resend"` when `RESEND_API_KEY` is set, else `"smtp"` when `SMTP_HOST` is set, else `null` |
| anything else | `null` |

The value is trimmed and lower-cased. For every variable in this spec, a value that is empty or
only whitespace counts as unset, because a copied `.env.example` leaves unused variables blank.
One provider is active. There is no failover: a second
provider re-sending after the first one's unclear failure would duplicate mail.

With `null`, `getResend()` throws the error it throws today, with the text
`No email provider is configured (set RESEND_API_KEY, or SMTP_HOST). Email sending is unavailable.`

### D3. SMTP configuration

| Variable | Meaning | Default |
| --- | --- | --- |
| `SMTP_HOST` | Server host. May be an internal name (a mail catcher in Docker). No host guard. | none |
| `SMTP_PORT` | Port | `587` |
| `SMTP_SECURE` | `true` for TLS from the first byte | `true` when the port is 465, else `false` |
| `SMTP_USER`, `SMTP_PASSWORD` | Login. Both unset means no authentication. | unset |
| `SMTP_IDEMPOTENCY_HEADER` | Name of a mail header that carries the idempotency key. Letters, digits and hyphens only; anything else is a configuration error. | unset (no header) |

`EMAIL_FROM` is unchanged (default `alerts@hust.so`). A self-hosted install must set it to an
address its server accepts.

Timeouts are fixed: connection 10 s, greeting 10 s, socket 30 s. nodemailer's defaults are 2 min,
30 s and 10 min, and the cron routes stop work at 240 s. No connection pool.

### D4. How an SMTP result maps to Resend's shape

Verified in the nodemailer 10.6.1 tarball: an error carries `code`, `responseCode`, `response`,
`permanent` (set whenever there is a `responseCode`: true for 5xx except 503) and, for `ETIMEDOUT`,
`timeoutType` (`CONNECT_TIMEOUT`, `GREETING_TIMEOUT`, `UPGRADE_TIMEOUT`, `SOCKET_TIMEOUT`). A refused
connection is `code: "ESOCKET"` with `originalCode: "ECONNREFUSED"`. `ECONNECTION` is not a
connect-phase code: nodemailer also raises it for "Server closed the connection" while a send is
pending, so it says nothing about whether the message was accepted.

| SMTP outcome | `error.name` | `error.statusCode` | Effect in `send.ts` |
| --- | --- | --- | --- |
| Accepted | none (`data.id` is the Message-ID) | none | success |
| Reply 5xx, key header sent, reply text matches `/idempoten/i` and `/already been used/i` | `invalid_idempotent_request` | 409 | `replayed` |
| Reply 4xx, key header sent, reply text matches `/idempoten/i` and `/being processed/i` | `concurrent_idempotent_requests` | 409 | `in_flight` |
| The payload has a field other than `from`, `to`, `subject`, `html` | `smtp_unsupported_field` | 422 | not retried, nothing sent |
| Any other reply with `permanent: false` | `smtp_deferred` | 503 | retried |
| Any other reply with `permanent: true` | `smtp_rejected` | 422 | not retried |
| No reply, and the connection was never set up: `code` is `EDNS`, or `originalCode` is `ECONNREFUSED`, `ENOTFOUND`, `EHOSTUNREACH`, `ENETUNREACH` or `EAI_AGAIN`, or `code` is `ETIMEDOUT` with a connect, greeting or upgrade `timeoutType` | `smtp_unreachable` | 503 | retried |
| Anything else (`ECONNECTION`, a socket timeout mid-session, a dropped connection) | `smtp_unknown` | 422 | not retried |

The rule behind the last four rows: retry only when the server certainly did not accept the
message. A socket timeout after the message was sent may mean it was accepted, so it is not
retried inside `withRetry`.

The two idempotency rows match the documented wording, not just the word "idempotency".
`replayed` makes the alert and nudge runs record the period as sent, so a looser match could mark
an email delivered that never went out (for example a reply that rejects the key's format).

The adapter never throws. Every failure comes back as `{ data: null, error }`, as Resend's client
does.

### D5. Duplicates

SMTP has no idempotency (RFC 5321 section 6.1, RFC 1047). Two measures, neither needs a schema
change:

1. **Key header.** When `SMTP_IDEMPOTENCY_HEADER` is set and a send has a key, the adapter adds
   that header with the key as its value. Verified in vendor docs: Resend's SMTP reads
   `Resend-Idempotency-Key`; Lettermint reads `Idempotency-Key` and answers `250` for a repeat with
   the same content, `550 5.7.0` for the same key with different content, and `451 4.7.0` while the
   first is in flight. Resend does not document its SMTP replies for a repeat, so the `/idempoten/i`
   match in D4 is confirmed for Lettermint only. A relay that ignores the header just delivers.
2. **Run lock.** A job-alert run takes one transaction-scoped Postgres advisory lock per frequency
   in its request, and a nudge run takes one, for the whole run. This is the pattern
   `funnel-snapshots.ts` already uses. A second run that finds a lock held answers 409 and sends
   nothing. This closes the overlapping-attempt case for every provider, Resend included.
   - The lock is per frequency because the daily and weekly schedules both fire at 08:00 on
     Mondays. Runs of different frequencies read different alerts and must not block each other.
   - Trigger retries a failed run three times about 1 s and 2 s apart, which is shorter than a run.
     So a run that meets a held lock usually ends FAILED. For a retry of the same run that is a
     false alarm: the first attempt finishes the work. A manual run started during a scheduled run
     of the same frequency has to be started again. Before the lock, both sent and the user got
     two emails.
   - A nudge run takes no lock while `FOLLOW_UP_NUDGES_ENABLED` is off, since a disabled run is
     documented to make no database query.

Two known limits of this design:

- The key is built from internal ids (`job-alert/<alertId>/...`, `follow-up-nudge/<userId>/...`).
  A relay that does not strip the header delivers it to the recipient, who is the user those ids
  belong to. Leave `SMTP_IDEMPOTENCY_HEADER` unset for a relay that does not use it.
- `send.ts` retries a failed send three times. With an SMTP host that accepts no connection and
  does not refuse it either, each attempt waits the 10 s connection timeout, so one email can take
  about 45 s to fail. The verification and password reset emails are sent inside the request, so
  that request is slow for as long as the server is unreachable. A refused connection fails at once.

What stays open on a relay without key support, in both cases for one email:

- A crash, or a failed database write, between an accepted send and recording it. The next run
  sends that email again.
- A connection that drops after the message was sent and before the server's reply arrives
  (`smtp_unknown` in D4). `send.ts` does not retry it, so the run counts the send as failed and
  leaves the marker untouched. The Trigger retry of the run then sends it again, and the server may
  have accepted the first one. Found during implementation.

Rejected: a send ledger table. It needs a migration and owner approval, and a crash between the
send and the ledger write leaves the same doubt.

### D6. The run lock and idle transactions

The lock transaction sits idle while the run works on other connections, for up to 240 s.

- Local stack (`postgres:16`, checked 2026-12-03): `idle_in_transaction_session_timeout` is 0, the
  PostgreSQL default, so nothing ends the transaction.
- This fork has no production database yet. Upstream's is not reachable from here.
- The lock transaction sets `idle_in_transaction_session_timeout` to `0` for itself with
  `set_config(..., true)`, so a server-level setting cannot end it.
- A connection pooler's own idle-transaction limit cannot be overridden from SQL. If one ends the
  lock transaction mid-run, the lock is released and the run answers non-2xx at the end. The emails
  it sent are recorded by their markers, so the retry finds nothing due. The result is the same as
  having no lock for that run.

### D7. Configuration checks, tests and docs

- `startup-checks.ts` warns "Transactional emails will not be sent" only when
  `resolveEmailProvider()` is `null`, naming both ways to configure one.
- `env.ts` stops requiring `RESEND_API_KEY` in production.
- `.env.example` documents `EMAIL_PROVIDER` and the `SMTP_*` variables.
- `tests/e2e/authed/organizations.authed.spec.ts` skips its "no email provider" test when either
  provider is configured.
- `docs/internal/CRON_ENDPOINTS.md`, `.claude/rules/auth-guests.md` and
  `.claude/rules/referrals-organizations.md` say which guarantees hold per provider.
- `docs/upstream-review/deviations.md` gets a row for this feature.

## Out of scope

- A plain-text part, a `List-Unsubscribe` header, DKIM signing, connection pooling.
- A stable `Message-ID` derived from the key. Receiver-side dedupe on it is unproven (Exchange also
  compares submit time; Gmail's behavior is undocumented).
- A mail catcher service in the workspace Docker stack. That stack lives outside this repository.
- Moving emails onto the notification plugin registry.

## Sources

- nodemailer 10.6.1 package source (`dist/esm/errors.js`, `dist/esm/smtp-connection/index.js`)
- https://nodemailer.com/errors and https://nodemailer.com/smtp
- https://resend.com/docs/dashboard/emails/idempotency-keys and https://resend.com/docs/send-with-smtp
- https://lettermint.co/docs/platform/emails/idempotency
- https://www.rfc-editor.org/rfc/rfc5321.txt (section 6.1) and https://www.rfc-editor.org/rfc/rfc1047
