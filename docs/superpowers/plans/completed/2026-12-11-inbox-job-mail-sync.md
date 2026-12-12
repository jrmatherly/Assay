# Inbox Job-Mail Sync and Storage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Finished (code) 2026-12-11; moved to `completed/` by owner decision before its release. Its release steps (Task 12 Steps 3 and 4) run with plan 3's Task 11. Owner decision 2026-12-11: plans 1 to 3 ship as one release once all three are built, and the real-mail check is not run before that release. Written 2026-12-11. Plan 1 of 3 of the Inbox rework. Plan 2 (`completed/2026-12-11-inbox-status-suggestions.md`) and plan 3 (`2026-12-11-inbox-hardening.md`) ship after it, each with its own release.

**Goal:** When a user connects a personal mailbox, Assay takes only job mail, keeps it for a bounded time, and stops changing an application's stage by itself.

**Architecture:** The sync reads only the headers of new mail, by IMAP UID above a stored watermark. A pure sender check (`passesJobGate`) decides which bodies to download. Claude Haiku 5.5 labels each downloaded message, and only mail with a job label is stored. The daily cleanup deletes inbound job mail after 180 days unless it is linked to an open application. The automatic stage advance is removed. Plan 2 adds suggestions at the one call site this plan leaves.

**Tech Stack:** imapflow 1.7.8, mailparser, Vercel AI SDK 6.0.343 (`generateText`), `@ai-sdk/anthropic` 3.0.146, `@openrouter/ai-sdk-provider` 2.10.0, Drizzle with `db:push`, Jest (ts-jest).

**Spec:** No separate spec. The requirements are the owner's decisions below and the review findings F1 to F21 named in each task. The prototype and its data are in `private/research-2026-12-11-inbox-classifier/`, which is gitignored and exists only on the owner's machine.

## Owner's decisions (2026-12-11, final)

1. **Storage: a sender check, then job mail only.** For new mail, read only the headers. Download a body only when the From or Reply-To domain is an applicant-tracking, scheduling or document-signing service (`ATS_DOMAINS`, which holds `docusign.net`) or the domain of a company the user applied to or saved, when the From address is a LinkedIn or Indeed application or InMail sender (`BOARD_SENDERS`), or when the From or the subject names such a company. Store the email only when it also gets a job label (`category != "other"`). Store nothing for other mail, not even sender or subject. The account's UID watermark is the only thing kept.
2. **Retention.** Inbound job mail is deleted 180 days after it arrives. Mail linked to an application that is still open is kept until that application closes (`rejected` or `withdrawn`). Disconnect and account deletion delete everything through the existing cascades. Amended by the owner 2026-12-11: age is counted from the time the user's server received the mail, `email_messages.received_at` (IMAP INTERNALDATE, which no sender can set), by the rule `least(coalesce(received_at, sent_at, created_at), created_at)`. The sync skips, without a body or a model call, new mail the server received more than 180 days ago, since the next cleanup would delete it. Outbound replies are kept until the user disconnects.
3. **Stage changes are suggestions.** Nothing moves a stage without a click. This plan removes the automatic move. Plan 2 adds the suggestion.
4. **Classifier.** Claude Haiku 5.5 in two-step form, returning `{category, confidence}`. "Job mail" means `category != "other"`. The `isJobPipeline` flag is not used: its held-out recall was 96% in one run and 82% in the next.
5. **Billing.** The classifier is free and is not counted against user credits, like CV parsing.
6. **No AI key configured.** Store the mail that passes the sender check unlabelled (`category` null). Delete the keyword classifier.
7. **A message the model cannot label.** When the model answers but the reply does not parse, on the same message, in 3 sync runs in a row, the sync skips that message: it stores nothing for it and moves on. A call that fails (an outage, a timeout) never counts toward the 3, so an outage holds the mailbox but never drops mail. (Owner, 2026-12-11.) Amended by the owner 2026-12-11: a 400 whose error message starts with `claude refusal` (a proxy's form of a safety refusal; the direct API answers one with empty text, which is already unparseable) counts like an unparseable reply. The body cut and the From and Subject are made well formed before the call, since a cut can split an emoji and a lone surrogate fails the request. Any other failed call never counts, and a run in between that ends on such a failure neither counts nor resets the count.

## Background (verified 2026-12-11 at `fcfa8da`)

- **Today's sync stores everything.** `syncAccount` (`apps/web/lib/inbox-sync.ts:104-126`) inserts all 40 messages `fetchRecent` returns, with the full source downloaded (`apps/web/lib/mail.ts:221`, `source: true`). The 40 are the last by sequence number, and `email_messages.uid` is written but never read (F1, F5, F17).
- **The keyword classifier is wrong often enough to matter.** Measured on a 99-email corpus and a 45-email held-out set: wrong suggested moves 26 of 49 and 12 of 19, job recall 71% and 54%, non-job leakage 51% and 53%. A tightened rule set reached 90% recall on the corpus and 25% held-out (F19). `inbox-sync.ts:133` applies its label to the application with no approval, and `application-pipeline.ts:22-24` lets a rejection override an offer (F20).
- **Haiku 5.5, two-step prompt, effort low** (re-read from the prototype's result files on 2026-12-11 with `metrics.mts`):
  - At `confidence === "high"`: 69 of 69 suggested moves correct over three runs (33 of 33 corpus, 18 of 18 held-out twice). 2 of 71 real moves missed, both on the corpus.
  - Job recall (`category != "other"`): 57 of 58 corpus, 28 of 28 held-out.
  - Non-job leakage: 2 of 41 corpus, 1 and 2 of 17 held-out.
  - Effort medium gained nothing. A body cut to 150 characters hurt.
  - **No test email is longer than 388 characters** (corpus maximum 254, held-out 388). The effect of a long body is not measured.
  - Cost about $0.05 to $0.06 per 1,000 emails at list price.
  - Both sets are synthetic and written by Claude models, so the scores are optimistic.
- **Task 3, the implementation measured twice (2026-12-11),** both runs through a base-URL proxy (`ANTHROPIC_BASE_URL`), not the direct Anthropic API. Both runs gave the same corpus line: 0 wrong suggestions, 30 of 35 real moves suggested, 57 of 58 job mail labelled, 0 of 41 non-job mail labelled, 0 results other than `labelled`. Held-out: 0 wrong, 18 of 18 then 17 of 18 moves, 28 of 28 job, 0 of 17 non-job, 0 not labelled. The corpus misses the moves bar (at least 31 of 35) by one in both runs, so the miss is systematic, not variance. No wrong suggestion, so the plan did not stop. Step 4's run without the untrusted tag and rule (same proxy, once): corpus 0 wrong, 31 of 35 moves, 56 of 58 job, 0 of 41 non-job, 0 not labelled; held-out 0 wrong, 18 of 18, 28 of 28, 0 of 17, 0. The four corpus moves it missed were all at medium confidence (two scheduling, two offer). So the tag and rule cost one high-confidence move and no wrong suggestion. They stay, because they guard against instructions planted in mail, and the corpus moves bar is set to 30 of 35 to match the measured cost.
- **The sender check ("P3" in the prototype):** job recall 90% corpus and 82% held-out, non-job leakage 5% and 6%. The 82% held-out figure is circular: the prototype's stand-in company list was built from the held-out labels, so it overstates recall on a real mailbox. It misses cold recruiter mail from a company the user has not applied to. The owner accepts that.
- **imapflow 1.7.8** fetches `envelope`, `internalDate`, `headers` (a list of names), `uid` and `source` with a `maxLength` (`node_modules/imapflow/lib/imap-flow.d.ts:436-467`), and `mailbox.uidValidity` is a `bigint` (`:173`). It fetches with `BODY.PEEK`, so nothing is marked read. ENVELOPE has no References field, so `headers: ["references"]` is fetched beside it.
- **Effort is a provider option.** `@ai-sdk/anthropic` 3.0.146 takes `providerOptions.anthropic.effort` on the call (`anthropicLanguageModelOptions`, `dist/index.d.ts:303`; the `effort` at `:229` is the system-message option). `@openrouter/ai-sdk-provider` 2.10.0 takes `providerOptions.openrouter.reasoning.effort` (`dist/index.d.ts:394`).
- **Production reaches Anthropic through a base-URL proxy.** The production deployment sets `ANTHROPIC_API_KEY` and no `OPENROUTER_API_KEY`, and the owner routes inference through a proxy named by `ANTHROPIC_BASE_URL`, which `@ai-sdk/anthropic` reads (owner, 2026-12-11; not re-checked against the deployment here). Task 3 was run through the same kind of proxy.
- **A Drizzle error message holds the query's values.** `DrizzleQueryError` builds its message with `params: ${params}` (`node_modules/drizzle-orm/errors.js:13`), so logging `err.message` after a failed insert would log the subject and body. Logs on this path carry only `err.cause?.code ?? err.name`.
- **`model-router.ts` prefers OpenRouter.** `getPlatformModel` (`packages/ai/src/model-router.ts:73-98`) uses OpenRouter when `OPENROUTER_API_KEY` is set and wraps it in `withFreeModelFallback`, which answers on `openrouter/free` when credits run out. The classifier must not send mail to a free model, so it builds its own route (Task 2).
- **Any sync error parks the account.** `inbox-sync.ts:143-159` sets `status: "error"`, and the cron selects only `connected` (`apps/web/app/api/inbox/cron-sync/route.ts:24`), with no `orderBy` and no per-account time limit (F4, F18). `mail.ts:214-215` connects and takes the lock outside `try` (F16).
- **Production has 0 mailbox accounts and 0 stored messages**, so the release needs no data migration. A self-hosted deployment may have rows. Task 9 gives it a one-off removal.
- **The cleanup defaults to dry-run.** `JOBS_CLEANUP_MODE` unset means `dry-run` (`packages/triggers/src/work/cleanup.ts:42`). Task 8 keeps the mail rule out of that switch.

## Global Constraints

- pnpm only. No new dependency and no new environment variable.
- Use these names exactly. Plans 2 and 3 depend on them.
  - Columns, all nullable: `email_accounts.uid_validity text`, `email_accounts.last_uid bigint` (Drizzle `bigint("last_uid", { mode: "number" })`: a UID is a 32-bit unsigned number and can pass `integer`'s maximum), `email_accounts.label_failures integer` (runs in a row whose walk stopped on an unparseable reply at the message after `last_uid`; null means 0), `email_messages.reply_to text`, `email_messages.in_reply_to text`, `email_messages.references_header text`, `email_messages.category_confidence text` (enum `low`, `medium`, `high`), `email_messages.received_at timestamp` (IMAP INTERNALDATE, the retention clock; null on rows stored before it). The existing `email_messages.uid` stays `integer`, and no code reads it: an insert writes it only when the UID is at most 2,147,483,647 and writes null above that, so a large UID cannot fail the insert.
  - `InboxCategory`, `InboxConfidence`, `InboxClassification`, `InboxClassifyResult`, `classifyInboxEmail` in `packages/ai/src/inbox/classify-email.ts`, exported from `@ever-hust/ai`.
  - `MailEnvelope` (with `receivedAt: Date | null`, the INTERNALDATE), `fetchNewEnvelopes`, `fetchTextBodies` in `apps/web/lib/mail.ts`.
  - `loadJobCandidates(userId)` in `apps/web/lib/inbox-sync.ts`, the companies query the sync and the prune share.
  - `INBOX_MAIL_RETENTION_DAYS` and `inboxMailRule`, exported from `packages/triggers/src/work/cleanup.ts`.
  - `passesJobGate`, `NON_COMPANY_DOMAINS` in `apps/web/lib/inbox-gate.ts`.
  - The Message-ID fallback key: `<no-message-id.<hash>@assay.invalid>`, where `<hash>` is the first 32 hex characters of the SHA-256 of `<sentAt ISO string>|<fromAddr>|<subject>` (an empty string for each null). It holds no UID, so it survives a UIDVALIDITY reset. Plan 3 drops any id that ends with `@assay.invalid>` from reply headers.
- Fixed values live in one module, `apps/web/lib/inbox-limits.ts`, which Tasks 5, 6, 7 and 9 import: `ENVELOPES_PER_RUN = 500`, `BODY_MAX_BYTES = 262_144`, `BODY_CHUNK_SIZE = 10`, `STORED_BODY_MAX_CHARS = 20_000`, `FIRST_SYNC_LOOKBACK_DAYS = 180`, `CRON_RUN_BUDGET_MS = 240_000`, `CRON_ACCOUNT_BUDGET_MS = 45_000`, `ON_DEMAND_BUDGET_MS = 50_000`. Some values live beside their only user, because `packages/` cannot import from `apps/web`: `CLASSIFIER_BODY_CHARS = 4_000`, `CLASSIFIER_HEADER_CHARS = 1_000` and `CLASSIFIER_TIMEOUT_MS = 20_000` in `classify-email.ts` and `INBOX_MAIL_RETENTION_DAYS = 180` in `packages/triggers/src/work/cleanup.ts`.
- Inbound rows never write `body_html`. Outbound rows keep it.
- The classifier call sets `experimental_telemetry: { isEnabled: false }`. Email text never reaches Langfuse from this path.
- The classifier is not billed and takes no `toolModel`.
- The schema is push-managed: no migration files, and `pnpm db:push` run twice reports no changes the second time (`.claude/rules/database.md`).
- A `Date` in raw `sql` goes through `sql.param(value, column)` (`.claude/rules/database.md`).
- Match the surrounding style. Do not run Prettier over whole files. Repo-relative paths only. No LAN addresses or secrets in tracked files.
- Put Jest flags straight after `pnpm test`, never after `--`. Run `pnpm check-types` and `pnpm lint` before each commit that touches `.ts` or `.tsx`: Jest does not type-check.

## Review Focus

1. **The mailbox's UIDVALIDITY changes** (the provider rebuilt the folder). The user expects no duplicate rows and no lost new mail. The sync restarts as a first sync and the `(account_id, message_id)` index drops what is already stored. Test in Task 6.
2. **A message with no Message-ID is synced twice, across a UIDVALIDITY reset.** The user expects one row. The fallback key hashes date, sender and subject, not the UID. Test in Task 6. Accepted limit (ruling F-19): mail with neither a Message-ID nor a Date header takes its date from INTERNALDATE, which can change when the provider rebuilds the folder, so such mail may be stored twice after a UIDVALIDITY reset. Hashing an empty date instead would collide distinct mails.
3. **An AI provider is configured, and the model is down or answers text that does not parse.** The user expects nothing stored unlabelled and nothing lost: the walk stops before that message, the account stays connected, and the next run retries from it (decision 6 stores unlabelled mail only when no provider is configured). When the model answers but its reply never parses on one message, or a proxy answers a refusal (a 400 whose message starts `claude refusal`), the third run in a row skips that message and stores nothing (decision 7 as amended). An outage never skips. Tests in Task 2 and Task 6.
4. **One message carries a 25 MB attachment.** The operator expects at most `BODY_MAX_BYTES` downloaded and at most `STORED_BODY_MAX_CHARS` stored. Tests in Task 5 and Task 6.
5. **The IMAP server times out once.** The user expects the next hourly run to try again, not a parked account. Tests in Task 6 and Task 7.
6. **A first sync of a large mailbox.** It reads the newest 500 messages of the last 180 days and sets the watermark above them. Older mail in the window is never fetched. That is the trade-off for a first sync that finishes in one run, and the connect screen says so (Task 11). Test in Task 5.
7. **A run is killed mid-walk** (the platform's `maxDuration`, a deploy). The user expects the next run to start after the last chunk saved, not from the old watermark. Test in Task 6.

---

### Task 1: Schema columns

**Files:**
- Modify: `packages/db/src/schema/email.ts`

**Interfaces:**
- Produces: `emailAccounts.uidValidity` (`text("uid_validity")`), `emailAccounts.lastUid` (`bigint("last_uid", { mode: "number" })`), `emailAccounts.labelFailures` (`integer("label_failures")`), `emailMessages.replyTo` (`text("reply_to")`), `emailMessages.inReplyTo` (`text("in_reply_to")`), `emailMessages.referencesHeader` (`text("references_header")`), `emailMessages.categoryConfidence` (`text("category_confidence", { enum: ["low", "medium", "high"] })`), and `emailMessages.receivedAt` (`timestamp("received_at")`), added later by change A for the amended decision 2. Eight columns, all nullable, no default.

- [ ] **Step 1:** Add the seven columns. Change the comment on `category` to say it holds an `InboxCategory`, or null when unlabelled. Leave every index as it is: Task 6 fixes F6 with a fallback key, not a new index.
- [ ] **Step 2:** Run `pnpm db:push` twice against a throwaway Postgres. Expect seven added columns on the first run and "No changes detected" on the second.
- [ ] **Step 3:** Run `pnpm test --selectProjects db` and `pnpm check-types`. Expect PASS.
- [ ] **Step 4: Commit** `feat(db): add mailbox watermark and reply header columns`.

### Task 2: The Haiku classifier

**Files:**
- Create: `packages/ai/src/inbox/classify-email.ts`
- Modify: `packages/ai/src/model-router.ts` (add `getInboxClassifierModel`), `packages/ai/src/index.ts` (exports)
- Test: `packages/ai/src/inbox/classify-email.test.ts`, `packages/ai/src/model-router.test.ts`

**Interfaces:**
- Produces:

```ts
// packages/ai/src/inbox/classify-email.ts, exported from @ever-hust/ai
export type InboxCategory = "offer" | "rejection" | "interview" | "scheduling" | "recruiter" | "application" | "other";
export type InboxConfidence = "low" | "medium" | "high";
export interface InboxClassification { category: InboxCategory; confidence: InboxConfidence }
export const INBOX_CATEGORIES: readonly InboxCategory[];
export const INBOX_CLASSIFIER_SYSTEM: string;
export type InboxClassifyResult =
  | { kind: "labelled"; classification: InboxClassification }
  | { kind: "no-model" }  // neither key is set: the caller stores the mail unlabelled (decision 6)
  | { kind: "failed"; reason: "error" | "unparseable" };   // a model is set; "error": the call failed or timed out, "unparseable": it answered and the reply did not parse
export function classifyInboxEmail(input: { from: string | null; subject: string | null; body: string }): Promise<InboxClassifyResult>;

// packages/ai/src/model-router.ts
export function getInboxClassifierModel(): { model: LanguageModel; providerOptions: NonNullable<Parameters<typeof generateText>[0]["providerOptions"]> } | null;
```

The `providerOptions` type is the one `generateText` takes (`Record<string, JSONObject>`). A `Record<string, Record<string, unknown>>` does not pass `check-types`, and naming `ProviderOptions` would need `@ai-sdk/provider-utils` as a new direct dependency.

`INBOX_CLASSIFIER_SYSTEM` is this text, copied from the prototype's `run.mts` (`SYSTEM` with the `SYSTEM2` reply line). Do not reword it: the measurements belong to this wording. The reply line still asks for `isJobPipeline` because the measured prompt did. The parser ignores that field (decision 4).

```text
You classify one email from a job seeker's inbox by what it means for this recipient's own job search.
Categories:
- offer: a job offer made to this person, or the paperwork for it
- rejection: this person's application or candidacy is declined, or the role they applied to is closed
- interview: invites, confirms or changes an interview, screen, assessment or interview round for this person
- scheduling: asks this person to pick, confirm or change a time for a call or interview
- recruiter: outreach about a role this person has not applied to
- application: confirms this person applied
- other: anything else, including job alerts, newsletters, career advice, marketing, scams and non-job mail
Judge what the email does, not which words it uses. Reply with only JSON: {"isJobPipeline": <true if it is about this person's own application or candidacy at a specific employer>, "category": "<one category>", "confidence": "low|medium|high"}
```

- [ ] **Step 1: Write the failing tests.** Mock `ai`'s `generateText` and `../model-router`'s `getInboxClassifierModel`.
  - `classifyInboxEmail`:
    - Reply `{"isJobPipeline": true, "category": "offer", "confidence": "high"}` gives `{ kind: "labelled", classification: { category: "offer", confidence: "high" } }`.
    - A reply wrapped in a code fence or followed by prose still parses.
    - `"category": "spam"` gives `{ kind: "failed", reason: "unparseable" }`. A missing or unknown `confidence` gives the same.
    - `generateText` rejects, or the 20-second signal aborts it: `{ kind: "failed", reason: "error" }`, and one `console.warn` that holds no email text.
    - `getInboxClassifierModel` returns null: `{ kind: "no-model" }`, and `generateText` is never called.
    - The call receives `system` equal to `INBOX_CLASSIFIER_SYSTEM` followed by a blank line and `UNTRUSTED_CONTENT_RULE`, `experimental_telemetry: { isEnabled: false }`, `maxRetries: 1`, `maxOutputTokens: 1024`, an `abortSignal` (`AbortSignal.timeout(CLASSIFIER_TIMEOUT_MS)`, 20 seconds, a constant beside `CLASSIFIER_BODY_CHARS`) and the route's `providerOptions`. A call that times out gives `{ kind: "failed", reason: "error" }`. Without the signal one hung call could outlast the cron's 300-second `maxDuration`, because the sync checks its deadline only between calls.
    - The prompt is `untrusted("From: <from>\nSubject: <subject>\n\n<body>", "email")`. A 10,000-character body reaches the model cut to `CLASSIFIER_BODY_CHARS` (4,000), and a 50,000-character From or Subject cut to `CLASSIFIER_HEADER_CHARS` (1,000). A null `from` or `subject` is an empty string. The whole text goes through `.toWellFormed()` before `untrusted()`, so a cut that splits an emoji sends no lone surrogate.
    - A 400 whose error message starts with `claude refusal`, alone or inside a `RetryError`, gives `{ kind: "failed", reason: "unparseable" }` (amended decision 7). Any other 4xx or 5xx gives `reason: "error"`, and only the message prefix is matched, since a body can echo request text.
    - A snapshot-style case asserts the first and last lines of `INBOX_CLASSIFIER_SYSTEM`, so a reword fails a test.
  - `getInboxClassifierModel` (set and restore `process.env` around each case):
    - `ANTHROPIC_API_KEY` set: a model with `providerOptions` `{ anthropic: { effort: "low" } }`.
    - Only `OPENROUTER_API_KEY` set: a model with `{ openrouter: { reasoning: { effort: "low" } } }`.
    - Neither set: null.
- [ ] **Step 2: Run** `pnpm test --selectProjects ai --testPathPatterns "classify-email|model-router"`. Expect FAIL (module missing).
- [ ] **Step 3: Implement.**
  - `getInboxClassifierModel`: with `ANTHROPIC_API_KEY`, `anthropic("claude-haiku-5-5")`. Else with `OPENROUTER_API_KEY`, `getOpenRouterProvider()!.chat("anthropic/claude-haiku-5.5")`. Never `getPlatformModel`: its free-model fallback would send mail to `openrouter/free`.
  - `classifyInboxEmail`: one `generateText` call. Parse with the prototype's two regular expressions, `/"category"\s*:\s*"(\w+)"/` and `/"confidence"\s*:\s*"(\w+)"/`, and check each value against its list: a reply that fails either check is `{ kind: "failed", reason: "unparseable" }`. Catch every error from the call and return `{ kind: "failed", reason: "error" }`. The warning names the error's `name` only.
  - Export the types `InboxCategory`, `InboxConfidence`, `InboxClassification` and `InboxClassifyResult`, and `INBOX_CATEGORIES` and `classifyInboxEmail`, from `packages/ai/src/index.ts`.
- [ ] **Step 4: Run** the same command, then `pnpm check-types`. Expect PASS.
- [ ] **Step 5: Commit** `feat(ai): classify inbox mail with Haiku 5.5`.

### Task 3: Regression check of the real classifier

The prototype ran the prompt through the `claude` CLI. The implementation runs it through the AI SDK, adds the untrusted-content tag and rule, and caps the body. This task measures the implementation itself.

**Files:**
- Create: `packages/ai/src/inbox/classify-email.eval.test.ts`

**Interfaces:**
- Consumes: Task 2's `classifyInboxEmail`.

- [ ] **Step 1: Write the opt-in test.** `describe.skip` unless `INBOX_EVAL_DIR` is set, as the `*.integration.test.ts` files do with their variables. For each of `corpus.json` and `heldout.json` in that directory, call `classifyInboxEmail({ from, subject, body })` for every email, six at a time, with a 10-minute Jest timeout. Score with the rules of the prototype's `metrics.mts`: `scheduling` counts as `interview`, a move is `offer`, `rejection` or `interview`, a suggestion is a move at `confidence === "high"`, and an email is job mail when its `kind` is `pipeline`. Print one summary line per set. Assert the pass bar.
- [ ] **Step 2: The pass bar.** Each line except the first sits one or two emails below the measured result, because labels changed on 2 of 45 emails between runs. The first line has no slack.

| Measure | Corpus (99) | Held-out (45) |
| --- | --- | --- |
| Wrong suggestions at high confidence | 0 | 0 |
| Real moves suggested at high confidence | at least 30 of 35 | at least 17 of 18 |
| Job mail labelled other than `other` | at least 55 of 58 | at least 26 of 28 |
| Non-job mail labelled other than `other` | at most 4 of 41 | at most 3 of 17 |
| Results other than `labelled` | 0 | 0 |

- [ ] **Step 3: Run it twice.** It needs a real key, and this machine has none in its environment: ask the owner for `ANTHROPIC_API_KEY` for this run (about $0.02 for both passes). Run `INBOX_EVAL_DIR=private/research-2026-12-11-inbox-classifier pnpm test --selectProjects ai --testPathPatterns classify-email.eval` two times. Expect PASS both times. Do not substitute the CLI prototype: it does not run the implementation. Run with `ANTHROPIC_API_KEY` only and `OPENROUTER_API_KEY` unset, so the direct Anthropic route is measured: production runs that route (Background).
- [ ] **Step 3b (optional, only when an OpenRouter key is available): one-call smoke test of the OpenRouter route.** Add a second `describe("OpenRouter route")`, skipped unless `INBOX_EVAL_OPENROUTER=1`, that unsets `ANTHROPIC_API_KEY` for the case, classifies the first email of `heldout.json` once, and asserts `kind === "labelled"`. It proves that the `anthropic/claude-haiku-5.5` slug and `reasoning.effort` are accepted. It measures nothing. Run `INBOX_EVAL_OPENROUTER=1 INBOX_EVAL_DIR=private/research-2026-12-11-inbox-classifier pnpm test --selectProjects ai --testPathPatterns classify-email.eval --testNamePattern "OpenRouter route"` with the owner's OpenRouter key. If no key is available, record "OpenRouter route not run" in Background.
- [ ] **Step 4: If a run fails the bar.** A wrong suggestion at high confidence stops the plan: report the email ids to the owner. For any other miss, run once more without the untrusted tag and rule to learn whether they caused it, and report both results. Do not change the prompt to pass.
- [ ] **Step 5:** Add the two runs' summary lines to this plan's Background. **Commit** `test(ai): opt-in regression check for the inbox classifier`.

### Task 4: The sender check

**Files:**
- Create: `apps/web/lib/inbox-gate.ts`
- Modify: `apps/web/lib/inbox-sync.ts:7` and `apps/web/components/inbox/inbox-view.tsx:24` (imports), `apps/web/lib/inbox-sync.ts` (`matchJob`'s domain filter), `apps/web/lib/application-pipeline.ts:3` (`EmailCategory` becomes `InboxCategory` from `@ever-hust/ai`, type-only)
- Test: `apps/web/lib/__tests__/inbox-gate.test.ts`, `apps/web/lib/__tests__/inbox-sync.test.ts` (the `matchJob` cases)

**Interfaces:**
- Consumes: `MailEnvelope` from Task 5 as a type. Until Task 5 lands, declare the parameter inline as `{ fromAddr: string | null; replyTo: string | null; subject: string | null }`. Task 5 switches it to `Pick<MailEnvelope, "fromAddr" | "replyTo" | "subject">`.
- Produces: `passesJobGate(env, companies: Array<{ name: string | null; domain: string | null }>): boolean`, `NON_COMPANY_DOMAINS` and `isNonCompanyDomain(domain: string): boolean` (true for a listed domain or a subdomain of one). Also `senderDomain`, `urlDomain` and `CATEGORY_LABELS: Record<InboxCategory, string>`, moved unchanged from `email-classify.ts`. The module imports only types, because the client component `inbox-view.tsx` imports it.

The rule is the prototype's "P3". The check passes when any of these holds:

1. The domain of `fromAddr` or of `replyTo` is one of `ATS_DOMAINS` or a subdomain of one.
2. The bare address of `fromAddr` matches one of `BOARD_SENDERS`.
3. The domain of `fromAddr` or of `replyTo` is a company's `domain` or a subdomain of it, and that company domain is not in `NON_COMPANY_DOMAINS`.
4. A company's `name`, at least 4 characters long, appears as a whole word in `fromAddr` or `subject`, compared in lower case with the lookarounds `matchJob` uses (`inbox-sync.ts:51-52`).

```ts
export const ATS_DOMAINS = ["greenhouse.io", "greenhouse-mail.io", "lever.co", "myworkday.com", "workday.com", "ashbyhq.com", "icims.com",
  "smartrecruiters.com", "workablemail.com", "workable.com", "jobvite.com", "taleo.net", "successfactors.com", "bamboohr.com",
  "breezy.hr", "recruitee.com", "jazzhr.com", "applytojob.com", "teamtailor.com", "personio.de", "rippling.com", "dover.com",
  "gem.com", "goodtime.io", "calendly.com", "hackerrank.com", "codesignal.com", "coderpad.io", "karat.com", "checkr.com",
  "hirevue.com", "docusign.net"];
// Job boards: only their application and InMail senders, never the alert senders.
export const BOARD_SENDERS = [/^jobs-noreply@linkedin\.com$/, /^inmail-hit-reply@linkedin\.com$/, /^indeedapply@indeed\.com$/];
// Never a company's own domain: job boards and free mail. A LinkedIn job's companyUrl is
// https://www.linkedin.com/company/<slug> (Trommel normalizes it), so its domain is linkedin.com.
export const NON_COMPANY_DOMAINS = ["linkedin.com", "indeed.com", "glassdoor.com", "ziprecruiter.com", "gmail.com",
  "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "me.com", "mac.com", "aol.com",
  "proton.me", "protonmail.com"];
```

`matchJob` uses the same list: its domain filter skips a candidate whose `domain` is a non-company domain, so a LinkedIn alert is not linked to a saved LinkedIn job by domain. The name match still applies.

Three points differ from the prototype. `NON_COMPANY_DOMAINS` is new. The 4-character floor on names comes from `matchJob`, so a company named "X" does not pass every mail. `replyTo` is also checked, because the brief's signature carries it and applicant-tracking mail often sets it to the employer.

- [ ] **Step 1: Write the failing tests.**
  - `Acme Recruiting <no-reply@us.greenhouse-mail.io>` passes with no companies.
  - `jobs-noreply@linkedin.com` passes. `jobalerts-noreply@linkedin.com` does not.
  - `x@mail.acme.com` passes with company domain `acme.com`. `x@dropbox.com` does not pass with company domain `box.com`.
  - A saved LinkedIn job (company domain `linkedin.com`, from `urlDomain("https://www.linkedin.com/company/acme")`, name `Acme Corp`) and `jobalerts-noreply@linkedin.com`, subject `New jobs for you`: does not pass. A company domain `gmail.com` and `friend@gmail.com`: does not pass.
  - `matchJob` (in `inbox-sync.test.ts`): the same LinkedIn candidate and sender give null.
  - Subject `Your application to Northwind` passes with company name `Northwind`. Company name `Meta` does not pass subject `Your metadata report`. Company name `X` passes nothing.
  - `from` a Gmail address with `replyTo` `talent@acme.com` passes with company domain `acme.com`.
  - `news@substack.com`, subject `5 interview tips`, no matching company: does not pass.
  - Null `fromAddr`, `replyTo` and `subject`: does not pass.
  - Move the three `senderDomain` cases from `apps/web/lib/email-classify.test.ts:136-152` into this file.
  - When `INBOX_EVAL_DIR` is set, also run the check over both sets with `appliedCompanies` from `corpus.json` and assert job mail passing at least 52 of 58 corpus (measured 90%) and non-job mail passing at most 3 of 41. Skip that case otherwise.
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns inbox-gate`. Expect FAIL.
- [ ] **Step 3: Implement**, then point the three importers at the new module. Leave `classifyEmail` and its file in place: Task 6 deletes them when the sync stops calling them.
- [ ] **Step 4: Run** the test, `pnpm test --selectProjects web-lib --testPathPatterns "inbox|application-pipeline"` and `pnpm check-types`. Expect PASS.
- [ ] **Step 5: Commit** `feat(inbox): add the sender check for job mail`.

### Task 5: Header-first IMAP fetch

**Files:**
- Create: `apps/web/lib/inbox-limits.ts` (every value of Global Constraints' "Fixed values" list that lives in `apps/web`)
- Modify: `apps/web/lib/mail.ts` (remove `fetchRecent` and `ParsedMail`, add the two functions; keep `threadKeyFor`; `imapClient` gains `socketTimeout: 60_000`)
- Modify: `apps/web/lib/__tests__/mail-connect-pinning.test.ts:32,102-104` (it calls `fetchRecent`: call `fetchNewEnvelopes` instead)
- Test: `apps/web/lib/__tests__/mail-fetch.test.ts`

**Interfaces:**
- Produces:

```ts
export interface MailEnvelope {
  uid: number; messageId: string | null; inReplyTo: string | null; references: string[];
  fromAddr: string | null; replyTo: string | null; toAddrs: string | null; subject: string | null; sentAt: Date | null;
  receivedAt: Date | null; // IMAP INTERNALDATE (change A)
}
export interface MailDeadline { deadline?: number }
export function fetchNewEnvelopes(cfg: MailConfig, since: { uidValidity: string | null; lastUid: number | null }, max: number,
  opts?: MailDeadline): Promise<{ uidValidity: string; envelopes: MailEnvelope[] }>;
export function fetchTextBodies(cfg: MailConfig, uids: number[], maxBytes: number, opts?: MailDeadline): Promise<Map<number, string>>;
```

Behaviour the signatures do not fix:

- **UID addressing.** Every `search` and `fetch` passes `{ uid: true }` as its options argument: `client.search(query, { uid: true })` and `client.fetch(uids, query, { uid: true })` (`FetchOptions.uid`, `imap-flow.d.ts:620-622`). A `uid: true` inside the fetch query only adds the UID to each answer. Without the options argument the UID list is read as sequence numbers and the wrong messages are fetched. `search` can answer `false`, which counts as no UIDs.
- **Which UIDs.** Sort the searched UIDs ascending. Do not use CONDSTORE or QRESYNC.
  - First sync (`since.lastUid` is null, or `since.uidValidity` differs from the mailbox's): search `{ since: <now minus FIRST_SYNC_LOOKBACK_DAYS> }` and keep the highest `max`. Older mail in the window is never fetched (Review Focus 6). The caller's walk then sets the watermark to the highest UID it reaches.
  - Later sync: search `{ uid: "<lastUid + 1>:*" }`, drop any UID not above `lastUid` (IMAP answers `n:*` with the last message when `n` is past the end), and keep the lowest `max`, so a backlog is walked in order over several runs.
- **What is fetched.** `{ uid: true, envelope: true, internalDate: true, headers: ["references"] }`. No body and no `source`.
- **Field mapping.** An address is `Name <addr>` when it has a name, else the bare address. `fromAddr` and `replyTo` are the first address of each list. `toAddrs` joins the list with `", "`. `references` comes from `msg.headers`, a `Buffer` of the raw header lines (`imap-flow.d.ts:569`): decode it, drop the `References:` name, unfold the continuation lines, and keep each `<...>` id in order. A missing header gives `[]`. `sentAt` is the envelope date, else `internalDate`, and `receivedAt` is `internalDate` alone; a value imapflow could not parse is null. A blank Message-ID is null, so the sync gives it the fallback key. `uidValidity` is `String(mailbox.uidValidity)`.
- **Bodies.** `fetchTextBodies` fetches `{ uid: true, source: { maxLength: maxBytes } }` for the given UIDs in one connection and reads each with `simpleParser`, returning `parsed.text` cut to `maxBytes` characters. A message that fails to parse, or has no text, is left out of the map. An empty `uids` list returns an empty map without connecting.
- **Connection handling (F16).** In both functions `client.connect()` and `getMailboxLock("INBOX")` are inside `try`. The `finally` releases the lock when it was taken and always logs out. With `opts.deadline` the connection is closed when the deadline passes, LOGOUT included, and LOGOUT has its own 5-second limit, so a server that answers a byte a minute cannot hold the run (fix wave after the final review).
- **Errors.** Both functions throw the driver's error unchanged, so the caller can read `authenticationFailed`.

- [ ] **Step 1: Write the failing tests** against a fake `imapflow` (`jest.mock("imapflow")` with a class that records `search` and `fetch` arguments, as `mail-connect-pinning.test.ts` stubs the host guard).
  - First sync (`lastUid: null`): searches by `since`, within a minute of 180 days ago. With 700 matching UIDs (1 to 700) and `max` 500 it fetches UIDs 201 to 700, ascending.
  - Later sync (`lastUid: 41`, same `uidValidity`): searches `42:*`. A server that answers `[41]` gives no envelopes. With 700 UIDs above 41 and `max` 500 it fetches the 500 lowest, ascending.
  - A changed `uidValidity` searches by `since` and returns the new value.
  - The fetch query has `envelope` and `headers: ["references"]` and neither `source` nor `bodyParts`. Every `search` and `fetch` call, in both functions, receives `{ uid: true }` as its last argument. A `search` that answers `false` gives no envelopes.
  - Mapping: a named sender, a missing `replyTo`, two `to` addresses, a folded References header with three ids (the fake returns it as a `Buffer` starting `References: `), a missing envelope date falling back to `internalDate`.
  - `fetchTextBodies`: the query's `source.maxLength` equals `maxBytes`. An HTML-only message returns text without tags. A source cut in the middle of an attachment still returns its text part. An unparseable source is left out.
  - `connect()` rejects: the error propagates and `logout()` was called. `getMailboxLock` rejects: `logout()` was called and no `release` is attempted.
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns "mail-fetch|mail-connect-pinning"`. Expect FAIL.
- [ ] **Step 3: Implement.** `inbox-sync.ts` still imports `fetchRecent` until Task 6, so do Tasks 5 and 6 back to back and run `pnpm check-types` at the end of Task 6, not here.
- [ ] **Step 4: Run** the two test files. Expect PASS.
- [ ] **Step 5: Commit** together with Task 6.

### Task 6: Store job mail only, and stop moving stages

**Files:**
- Modify: `apps/web/lib/inbox-sync.ts` (`syncAccount`), `apps/web/lib/application-pipeline.ts` (delete `advanceApplicationStage`; keep `PipelineStage` and `nextStageFor` for plan 2), `apps/web/components/inbox/inbox-view.tsx` (the reply's `inReplyTo`, and `lastError` shown for a connected account), `apps/web/app/api/inbox/account/route.ts` and `apps/web/app/api/inbox/oauth/google/callback/route.ts` (reset the watermark on connect)
- Delete: `apps/web/lib/email-classify.ts`, `apps/web/lib/email-classify.test.ts`
- Test: `apps/web/lib/__tests__/inbox-sync.test.ts`, `apps/web/lib/__tests__/inbox-sync-last-error.test.ts`, `apps/web/lib/__tests__/application-pipeline.test.ts`, `apps/web/lib/__tests__/inbox-view.test.ts`

**Interfaces:**
- Consumes: `fetchNewEnvelopes`, `fetchTextBodies`, `threadKeyFor` (`mail.ts`) and the values in `inbox-limits.ts` (Task 5), `passesJobGate`, `senderDomain`, `urlDomain` (Task 4), `classifyInboxEmail` and `InboxClassifyResult` (Task 2), the Task 1 columns.
- Produces: `syncAccount(userId: string, account: EmailAccountRow, opts?: { deadline?: number }): Promise<SyncResult>`. `deadline` is an epoch time in milliseconds, passed on to both IMAP calls. `SyncResult` keeps its shape. `fetched` is the number of envelopes read and `stored` the rows inserted. `loadJobCandidates(userId): Promise<JobMatch[]>` is exported for Task 9.
- As built, the account writes are split. The progress write (`uidValidity`, `lastUid`, `labelFailures: 0` when the watermark moved, `updatedAt`) carries the watermark guard. The final write (`lastSyncedAt`, `status: "connected"`, `lastError`, `labelFailures` when the walk stopped on an unparseable reply, `updatedAt`) has no guard, so it lands even when the watermark did not move. Every run first writes `updatedAt` alone, before `resolveMailConfig`, so a run the host kills still goes to the back of the cron order. A thrown error that is neither a failed sign-in nor a refused host keeps `status` and writes the generic `lastError` "Assay could not reach your mail server. It will try again on the next sync.", never the driver's text (rulings F-5 and F-20).

One run of `syncAccount`, after `resolveMailConfig` as today:

1. Load the companies with the existing candidates query (`inbox-sync.ts:94-101`), which serves both `passesJobGate` and `matchJob`. Add an order to it: `applied` rows before `favorited`, then `userJobs.updatedAt` descending. Today it takes any 300 rows, and now the list decides what is stored: a company that falls outside the 300 has its mail fail the check, and the watermark passes that mail for good.
2. `fetchNewEnvelopes(cfg, { uidValidity: account.uidValidity, lastUid: account.lastUid }, ENVELOPES_PER_RUN)`.
3. Walk the envelopes in ascending UID order, in chunks of `BODY_CHUNK_SIZE` (10) envelopes. For each chunk:
   1. Stop when `Date.now()` is past `opts.deadline`. Check again before each envelope's classification.
   2. `fetchTextBodies(cfg, <the UIDs of the chunk's envelopes that pass passesJobGate>, BODY_MAX_BYTES)`. Skip the call when none pass.
   3. Walk the chunk's envelopes. An envelope that fails the check only moves the watermark. For an envelope that passes, inside its own `try`/`catch`:
      - `body` is its entry in the map, or `""` when the map has none (no readable text). The message is classified on sender and subject alone. It is not skipped.
      - `result = await classifyInboxEmail({ from, subject, body })`.
      - `result.kind === "failed"` with `reason: "error"`: stop the whole walk before this envelope. The watermark stays at the previous UID, so the next run retries it (decision 6 stores unlabelled mail only when no model is configured). `labelFailures` is not changed: an outage never counts toward a skip (decision 7).
      - `result.kind === "failed"` with `reason: "unparseable"` (decision 7):
        - It is the first envelope this run walked, the stored `uidValidity` matches, and `account.labelFailures ?? 0` is 2 or more: this is the third run in a row stuck on this message. Store nothing, log `[inbox-sync] account <id> uid <uid>: skipped after 3 unparseable replies` (no subject, no sender), and go on as for a message labelled `other`: the watermark becomes its UID.
        - Otherwise stop the walk before this envelope, as for `reason: "error"`. The final update writes `labelFailures`: the stored value plus 1 when this envelope was the first walked this run, else 1 (the walk moved first, so this is a different message's first try).
        - The counter counts runs, not calls. Every run that stops here is one try, the on-demand sync included.
      - `result.kind === "labelled"` with `category === "other"`: store nothing.
      - Otherwise insert one inbound row. `classification` is `result.classification`, or null for `no-model`. `category` and `categoryConfidence` come from it, or are both null (decision 6).
      - Name every column of the insert: `userId`, `accountId`, `uid` (null above 2,147,483,647, Global Constraints), `messageId`, `threadKey: threadKeyFor(subject)` (`threadKeyFor` stays in `mail.ts`; plan 3 replaces it), `direction: "inbound"`, `category`, `categoryConfidence`, `jobId` (from `matchJob`, as today), `fromAddr`, `replyTo`, `toAddrs`, `subject`, `snippet` (as today), `bodyText` (the body cut to `STORED_BODY_MAX_CHARS`), `inReplyTo`, `referencesHeader` (the ids joined with one space, or null) and `sentAt`. `bodyHtml` is not written.
      - `messageId` is the envelope's, or the fallback key from Global Constraints when it is null (F6). The existing unique index then drops a repeat, across a UIDVALIDITY reset too.
      - Remove every `\u0000` from each text value before the insert (F14).
      - Keep `.onConflictDoNothing().returning({ id })`. When a row comes back, count it. This is plan 2's call site. Leave exactly this comment there and no call: `// Plan 2: await suggestStageFromEmail(userId, jobId, emailMessageId, classification)`.
      - A caught error logs `[inbox-sync] account <id> uid <uid>: <err.cause?.code ?? err.name>` and the walk goes on (F4, F14). Never log `err.message`: a Drizzle error's message holds the inserted values (Background).
      - After the envelope the watermark becomes its UID.
   4. Save progress: update the account with `uidValidity`, `lastUid` (the watermark), `labelFailures: 0` when the watermark moved, and `updatedAt`. A run killed after this point resumes from here. The update's `where` adds `uid_validity IS DISTINCT FROM <new> OR last_uid IS NULL OR last_uid < <watermark>`, so an on-demand sync that overlaps the cron cannot move the watermark back.
4. Update the account once more: `uidValidity`, `lastUid` (unchanged when no envelope was walked, under the same `where` guard), `lastSyncedAt`, `status: "connected"`, `lastError: null`, `updatedAt`. When the walk stopped on a `failed` result, `labelFailures` is set as above, `SyncResult.error` is `"classifier unavailable"`, `status` is still `connected`, and `lastError` is "New mail could not be labelled. Assay will try again on the next sync." instead of null. The next run that walks past that message clears it. `lastError` already reaches the client (`publicAccount`), and the Inbox view shows it for a connected account too (today it shows it only with `status: "error"`, `inbox-view.tsx:213`), so a mailbox held up by the classifier is not silent.

Every return path writes `updatedAt`, the early ones included (`!cfg` at `inbox-sync.ts:89`, and the transient refusals at `:81` and `:147`), each with `.catch(() => {})` as the park write does. Task 7 orders the cron by `updatedAt`, and an account that returns early without writing it would stay at the front of every run.

Both connect routes reset the watermark: the upserts in `apps/web/app/api/inbox/account/route.ts:125-141` and `apps/web/app/api/inbox/oauth/google/callback/route.ts:40-60` set `uidValidity: null`, `lastUid: null` and `labelFailures: null` in their insert and their `set`. A user who reconnects a different mailbox would otherwise get a later sync from the old UID, and when the two mailboxes share a UIDVALIDITY every older message of the new one is skipped.

A run cut short by the deadline or a `failed` result is resumed by the next one from the watermark. A message whose insert keeps failing is skipped, so it cannot block the mailbox. A model that keeps failing to answer does block it, on purpose: storing that mail unlabelled would break decision 6. A model that answers but never parses on one message blocks it for two runs, and the third skips that message (decision 7).

When the run throws (F4):

- `err.authenticationFailed === true`: park the account with `lastError` "Mailbox sign-in failed. Check your app password, then reconnect."
- A `MailHostRefusedError` that is not transient: park it with the error's message, as today.
- Anything else (a timeout, a dropped connection, a database error): write only `updatedAt`, leave `status` and `lastError` alone, log `err.cause?.code ?? err.name`, and return that in `error`. Task 7's cron order reads `updatedAt`.

The reply box takes `inReplyTo` from the thread's last message (`inbox-view.tsx:310`). It must skip an id that ends with `@assay.invalid>`, so a fallback key is never sent as a header. Plan 3 owns the rest of reply threading.

- [ ] **Step 1: Write the failing tests.** Replace the mocks of `fetchRecent` and `advanceApplicationStage` with mocks of the two fetch functions, `@ever-hust/ai` (`classifyInboxEmail`) and a `db` double that records inserts and the account update.
  - Three envelopes, one passing the check: `fetchTextBodies` is called with that one UID and `BODY_MAX_BYTES`, and one row is inserted. Nothing about the other two reaches `db.insert`.
  - A passing envelope labelled `other`: no insert. The account's `lastUid` is still that envelope's UID.
  - Labelled `rejection` with `high`: the row has `category: "rejection"`, `categoryConfidence: "high"`, no `bodyHtml` key, and `uid`, `fromAddr`, `toAddrs`, `subject`, `sentAt`, `threadKey` and the reply header columns from the envelope.
  - Two stored envelopes with the subject `Your application` and different senders: both rows have the same `threadKey`, `threadKeyFor("Your application")`.
  - `classifyInboxEmail` resolves `{ kind: "no-model" }`: the row is inserted with `category: null` and `categoryConfidence: null`.
  - Three passing envelopes, and the second classifies as `{ kind: "failed", reason: "error" }`: the first is stored, the second and third are not classified past the failure and not stored, `lastUid` is the first's UID, `status` stays `connected`, `error` is `"classifier unavailable"` and `lastError` holds the "could not be labelled" text (Review Focus 3). The next run that stores past it writes `lastError: null`.
  - `reason: "error"` on the first envelope with `labelFailures: 2` stored: the walk stops, nothing is skipped, and `labelFailures` stays 2.
  - `reason: "unparseable"` on the first envelope: with `labelFailures` null the update writes 1, with 1 it writes 2, and with 2 the message is skipped (no insert, no envelope text in any log), the walk goes on to the next envelope, `lastUid` passes it and `labelFailures` is written 0.
  - `reason: "unparseable"` on the second envelope after the first was stored, with `labelFailures: 2` stored: the walk stops before it and `labelFailures` is written 1.
  - A changed `uidValidity` with `labelFailures: 2` stored and `reason: "unparseable"` on the first envelope: not skipped, `labelFailures` written 1.
  - The companies query orders `applied` before `favorited`, then by `updatedAt` descending.
  - A UID of 3,000,000,000 is inserted with `uid: null` and still moves `lastUid` to 3,000,000,000.
  - Every progress update carries the watermark guard in its `where`. The `!cfg` early return and a transient refusal both write `updatedAt`.
  - `account/route.ts` and the Google callback: the upsert's values and `set` both hold `uidValidity: null`, `lastUid: null` and `labelFailures: null` (extend the existing route tests, or add one case each).
  - `inbox-view.test.ts`: a connected account with a `lastError` shows it.
  - A passing envelope that is missing from the `fetchTextBodies` map is classified with `body: ""` and stored when labelled.
  - A 300,000-character body is stored cut to 20,000 (Review Focus 4).
  - A subject and body holding `\u0000` are stored without it.
  - An envelope with `messageId: null` is inserted with the fallback key, which matches `/^<no-message-id\.[0-9a-f]{32}@assay\.invalid>$/`. The same envelope with another `uid` and `uidValidity` builds the same key (Review Focus 2).
  - The account row has `uidValidity: "1"` and the fetch answers `"2"`: `fetchNewEnvelopes` received the stored values, and the update writes `"2"` (Review Focus 1).
  - The second of three inserts rejects with an error whose message holds the subject and body text: the first and third are stored, `lastUid` is the third's UID, and no `console.warn` or `console.error` argument contains the subject or body text.
  - Twenty-five passing envelopes: `fetchTextBodies` is called three times (10, 10, 5 UIDs), and the account's `lastUid` is written after each chunk. When the third `fetchTextBodies` call rejects, the run ends and the saved `lastUid` is the twentieth UID (Review Focus 7).
  - `opts.deadline` already passed: no body fetch, no classification, no insert, `lastUid` unchanged, `status` connected.
  - A deadline that passes after the first chunk (fake clock): `fetchTextBodies` is called once, and `lastUid` is the tenth UID.
  - The fetch rejects with `{ authenticationFailed: true }`: the account is parked. It rejects with `new Error("ETIMEDOUT")`: the update sets `updatedAt` only, and neither `status` nor `lastError` is in it (Review Focus 5).
  - No test or source file imports `advanceApplicationStage`. `application-pipeline.test.ts` keeps its `nextStageFor` cases and loses the advance cases.
  - `inbox-view.test.ts`: a thread whose last message has a fallback key sends no `inReplyTo`.
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns "inbox-sync|application-pipeline|inbox-view"`. Expect FAIL.
- [ ] **Step 3: Implement.** Delete `email-classify.ts` and its test in the same change.
- [ ] **Step 4: Run** the tests, then `git grep -n -E "email-classify|classifyEmail|fetchRecent|advanceApplicationStage" -- apps packages` (expect no hits), `pnpm check-types` and `pnpm lint`. Expect PASS.
- [ ] **Step 5: Commit** Tasks 5 and 6 as `feat(inbox): sync job mail only and stop moving application stages`.

### Task 7: Cron fairness and a lighter message list

**Files:**
- Modify: `apps/web/app/api/inbox/cron-sync/route.ts`, `apps/web/app/api/inbox/sync/route.ts`, `apps/web/app/api/inbox/messages/route.ts:30-35`, `docs/internal/CRON_ENDPOINTS.md` (the inbox line and its note)
- Test: new `apps/web/lib/__tests__/inbox-cron-sync-route.test.ts` and `apps/web/lib/__tests__/inbox-messages-route.test.ts`. `cron-routes.test.ts` has no inbox case and mocks only `@ever-hust/triggers/work` (`:8-28`), so the cron-sync cases go in their own file, mocking `@ever-hust/db` and `../inbox-sync`.

**Interfaces:**
- Consumes: Task 6's `syncAccount(userId, account, { deadline })`, and `CRON_RUN_BUDGET_MS`, `CRON_ACCOUNT_BUDGET_MS` and `ON_DEMAND_BUDGET_MS` from `inbox-limits.ts`.

- [ ] **Step 1: Write the failing tests.**
  - The cron query orders by `emailAccounts.updatedAt` ascending. Every attempt writes `updatedAt` (Task 6), so this is "oldest attempt first", and an account that fails each hour goes to the back instead of holding the front.
  - Each `syncAccount` call receives a `deadline` `CRON_ACCOUNT_BUDGET_MS` (45 seconds) ahead.
  - With a fake clock, the loop starts no account after `CRON_RUN_BUDGET_MS` (240 seconds), and the answer is `{ accounts, synced, stored, failed, skipped }` with the rest counted in `skipped`. The route's `maxDuration` is 300: an account started at 240 seconds stops its walk by 285, which leaves time for its last chunk and the account update.
  - One account whose `syncAccount` returns a timeout error is counted in `failed`, the next account still runs, and nothing parks it (Review Focus 5).
  - The on-demand route passes a `deadline` `ON_DEMAND_BUDGET_MS` (50 seconds) ahead. Its `maxDuration` is 60, which leaves 10 seconds for the chunk in progress and the account update.
  - `GET /api/inbox/messages` returns no `bodyHtml` key on any message and still returns `bodyText`, `replyTo`, `category` and `categoryConfidence`.
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns "inbox-cron-sync-route|inbox-messages-route"`. Expect FAIL.
- [ ] **Step 3: Implement.** The messages route selects a named column list without `bodyHtml` (F17). Check `tests/e2e/` for the inbox routes and update any spec that reads the changed answers (`.claude/rules/api-routes.md`).
- [ ] **Step 4: Run** the tests and `pnpm check-types`. Expect PASS.
- [ ] **Step 5: Commit** `fix(inbox): sync the longest-waiting mailbox first, within a time limit per account`.

### Task 8: Retention in the daily cleanup

**Files:**
- Modify: `packages/triggers/src/work/cleanup.ts`
- Test: `packages/triggers/src/work/cleanup.test.ts`

**Interfaces:**
- Produces: `INBOX_MAIL_RETENTION_DAYS = 180`; `inboxMailRule(now: Date): SQL`; `CleanupResult` gains `inboxMail?: SimpleRuleResult` and `deletedInboxMail: number`.

The rule matches a row of `email_messages` when all of these hold:

- `direction = 'inbound'`.
- `least(coalesce(received_at, sent_at, created_at), created_at)` is more than 180 days before `now` (as amended by decision 2; the plan first had `least(coalesce(sent_at, created_at), created_at)`). `received_at` comes first because no sender can set it, so a forged `Date` header cannot delete mail early. The `least` stops a future date from keeping mail past the period.
- No open application exists: no row of `applications` has the same `user_id` and `job_id`, a `status` other than `failed`, and a `pipeline_stage` outside `rejected` and `withdrawn`. A row with a null `job_id` has no such application. A `failed` row is an apply action that failed, so it holds nothing open (plan 2 skips it for the same reason).

Outbound rows are not matched: decision 2 covers inbound mail. They go with the account on disconnect.

The mail rule does not read `JOBS_CLEANUP_MODE`. That switch defaults to `dry-run`, and a retention period the privacy page states must not depend on a job-cleanup setting. The rule runs first in `runCleanup`, before the `mode === "off"` return, and always deletes, in batches through `deleteRowsInBatches`. A failure is recorded in `errors` like any other rule's and does not stop the job rules.

Today's `runCleanup` cannot host it as written (`cleanup.ts:662-737`): `database`, `batch`, `errors` and `fail` are built after the `off` return, `simpleRule` deletes only when `mode === "delete"` (`:698`), and the `CronWorkError` for failed rules is thrown at the end. So:

- Move the building of `database`, `batch`, `errors` and `fail` above the `off` return. `assertReferencesCovered` stays after it: it guards the job and agent tables, not `email_messages`.
- Give the mail rule its own few lines (count, then `deleteRowsInBatches`) instead of `simpleRule`, so it deletes in every mode.
- On `off`, return early only after the mail rule, and throw the same `CronWorkError` when `errors` is not empty, so a failed mail delete is not reported as a skipped run.
- `fail` logs `err.message`. That is safe here: the rule's only bound value is the cutoff date.

- [ ] **Step 1: Write the failing tests**, in the file's existing style for `agentInstancesRule`.
  - The rule's SQL, rendered, names `direction`, `least(coalesce(`, the 180-day cutoff as a bound parameter, and the `applications` sub-select with `failed` and both stages.
  - With the fake database: an inbound row 181 days old with no job is deleted. One 179 days old stays. One 400 days old linked to an application at `interviewing` stays. The same row with the application at `rejected` is deleted. The same row with the application at `interviewing` and `status = 'failed'` is deleted. An outbound row 400 days old stays. A row created 181 days ago whose `sent_at` is a year in the future is deleted.
  - `runCleanup({ envMode: "dry-run" })` and `runCleanup({ envMode: "off" })` both delete the expired inbound row and report it in `deletedInboxMail`. Under `off`, a mail delete that rejects makes `runCleanup` throw `CronWorkError`, whose details still have `skipped: true` for the job rules.
  - The job rules' results under `dry-run` are unchanged.
- [ ] **Step 2: Run** `pnpm test --selectProjects triggers --testPathPatterns cleanup`. Expect FAIL.
- [ ] **Step 3: Implement.** Update the file's header comment: add the rule and say it ignores the mode. `emailMessages.jobId` stays in `JOB_REFERENCING_COLUMNS`.
- [ ] **Step 4: Run** the tests and `pnpm check-types`. Expect PASS. Check that `POST /api/cron/cleanup` passes the new fields through (`apps/web/lib/__tests__/cron-routes.test.ts`).
- [ ] **Step 5: Commit** `feat(cleanup): delete inbound job mail after 180 days unless its application is open`.

As built (ruling F-3), the row cases run on a real Postgres in `packages/triggers/src/work/cleanup-inbox-mail.integration.test.ts`, opt-in through `JOBS_SYNC_IT_DATABASE_URL`, and CI runs it in the "Job store integration test (Postgres)" step of `.github/workflows/ci.yml` (`cleanup-inbox-mail.integration` in its `--testPathPatterns`). `cleanup.test.ts` keeps the rendered-SQL and mode cases.

### Task 9: One-off removal of stored mail that is not job mail

Production has no rows, so nobody runs this there. A self-hosted deployment that connected a mailbox before this release holds every message of its last syncs. An operator runs this route by hand, once, after the upgrade.

**Files:**
- Create: `apps/web/lib/inbox-prune.ts`, `apps/web/app/api/cron/inbox-prune/route.ts`
- Test: `apps/web/lib/__tests__/inbox-prune.test.ts`, one auth case in `apps/web/lib/__tests__/cron-routes.test.ts`

**Interfaces:**
- Consumes: `passesJobGate`, `urlDomain` (Task 4), `classifyInboxEmail` (Task 2), `STORED_BODY_MAX_CHARS` and `CRON_RUN_BUDGET_MS` from `inbox-limits.ts`, `createCronHandler` (`apps/web/lib/cron-route.ts`).
- Produces: `runInboxPrune(opts: { mode: "dry-run" | "delete"; cursor?: number; deadline: number }): Promise<{ mode: string; scanned: number; deleted: number; relabelled: number; keptUnlabelled: number; errored: number; cursor: number; done: boolean }>`. `errored` counts rows skipped on a caught error, so a run that skipped rows is told apart from a clean one. It loads companies through `loadJobCandidates` (Task 6). The route's body is `{ mode?: "dry-run" | "delete", cursor?: number }`, validated with Zod (`cursor` is `z.number().int().nonnegative().max(INT4_MAX)`), default `dry-run`.

The route walks inbound rows with `category_confidence IS NULL` by `id > cursor`, 200 per batch, until none are left or `CRON_RUN_BUDGET_MS` (240 seconds, under its `maxDuration` of 300) has passed. It applies the new rules to each stored row:

1. Load the owner's companies with the query `syncAccount` uses, once per user per run.
2. The row fails `passesJobGate({ fromAddr, replyTo, subject }, companies)`: delete it.
3. Otherwise `classifyInboxEmail({ from, subject, body: bodyText ?? snippet ?? "" })`.
   - `labelled` as `other`: delete it.
   - `labelled` with a job label: set `category` and `category_confidence`, set `body_html` to null, and cut `body_text` to `STORED_BODY_MAX_CHARS`.
   - `no-model`: keep the row, set `category` and `body_html` to null, and cut `body_text` to `STORED_BODY_MAX_CHARS`. This matches decision 6.
   - `failed` with `reason: "error"`: stop the run before this row and return `done: false` with the cursor of the previous row, so the operator's next call retries it.
   - `failed` with `reason: "unparseable"`: treat it as `no-model` (as built, after the final review): set `category` and `body_html` to null, cut `body_text`, count it in `keptUnlabelled`, and go on. It has no confidence, so a later run tries it again, and a legacy keyword label does not survive.
4. A caught error on one row logs `[inbox-prune] row <id>: <err.cause?.code ?? err.name>`, never `err.message`, and the walk goes on.

The `category_confidence IS NULL` filter keeps the route off every row the new sync labelled. Without it, a second run would judge those rows again with today's companies and a model whose labels change on about 2 emails in 45 between runs, and could delete job mail. A null confidence holds the rows stored before this release and the rows the new sync stored with no model configured. Running the route over the second kind when a key has since been added labels them, which is wanted. Run with no key, it only re-applies the sender check to them.

`dry-run` makes the same model calls and writes nothing. The check uses the companies the user has applied to or saved today, so mail from a company they have since removed is deleted. The operator re-sends the returned `cursor` until `done` is true.

- [ ] **Step 1: Write the failing tests** with the `db` double from `inbox-sync.test.ts` and mocked gate and classifier inputs.
  - A newsletter row fails the check: deleted in `delete` mode, counted and untouched in `dry-run`.
  - A row passing the check and labelled `other` is deleted.
  - A row labelled `interview` with `high` is updated with both values and a null `body_html`.
  - The classifier returns `no-model`: the row stays, with `category` null.
  - The classifier returns `{ kind: "failed", reason: "unparseable" }` on one row: its `category` and `body_html` are nulled and `body_text` cut, it is counted in `keptUnlabelled`, and the walk goes on. In `dry-run` it is counted and untouched.
  - The classifier returns `{ kind: "failed", reason: "error" }` on the second of three rows: the first is handled, the second and third are untouched, and the answer is `done: false` with the first row's id as `cursor`.
  - An update that rejects with an error whose message holds the row's subject: the walk goes on, and no `console.warn` or `console.error` argument contains the subject.
  - Outbound rows are never selected, and neither are inbound rows with a `category_confidence`.
  - A `no-model` row with a 30,000-character `body_text` is cut to 20,000.
  - A deadline already passed returns `done: false` and the cursor it was given.
  - The route answers 401 without the cron secret and 400 for `mode: "purge"`.
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns "inbox-prune|cron-routes"`. Expect FAIL.
- [ ] **Step 3: Implement.** Export `runtime = "nodejs"`, `dynamic = "force-dynamic"` and `maxDuration = 300` from the route, as `apps/web/app/api/cron/cleanup/route.ts:5-6` does, and add the route to the `routes` list in `cron-routes.test.ts` (`:89`): its segment check (`:345-352`) fails a route without the first two. That file then imports the route, so add a `jest.mock` of `../inbox-prune` beside its mock of `@ever-hust/triggers/work`. Do not add a Trigger task or a schedule.
- [ ] **Step 4: Run** the tests and `pnpm check-types`. Expect PASS.
- [ ] **Step 5: Commit** `feat(inbox): add a one-off route that removes stored mail that is not job mail`.

### Task 10: Mailbox data in the user export

**Files:**
- Modify: `apps/web/app/api/user/export/route.ts`
- Test: `apps/web/lib/__tests__/user-export-route.test.ts` (new)

- [ ] **Step 1: Write the failing test.** Mock `@ever-hust/db` and `requireSessionUser`. The JSON has two new keys.
  - `mailbox`: the user's `email_accounts` row or null, with `email`, `username`, `authType`, the four host and port fields, the two TLS flags, `status`, `lastSyncedAt` and `createdAt`. It has no `passwordEnc`, no `oauthRefreshTokenEnc` and no `lastError`.
  - `mailboxMessages`: every `email_messages` row of the user, inbound and outbound, with all columns.
  - The existing keys are still present.
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns user-export-route`. Expect FAIL.
- [ ] **Step 3: Implement** with two more queries in the `Promise.all`. Select the account's columns by name, so a secret column added later is not exported by default.
- [ ] **Step 4: Run** the test and `pnpm check-types`. Expect PASS.
- [ ] **Step 5: Commit** `feat(export): include the connected mailbox and its stored mail`.

### Task 11: Tell the user what is taken, and document it

**Files:**
- Modify: `apps/web/components/inbox/inbox-connect.tsx:80-84,195`, `apps/docs/src/content/docs/privacy.mdx:20`, `apps/docs/src/lib/services.ts:13-16`
- Modify: `docs/internal/SELF_HOSTING.md` (the scheduled-work section near `:492-526`), `docs/internal/CRON_ENDPOINTS.md`, `docs/upstream-review/deviations.md`
- Create: `.claude/rules/inbox-sync.md`; modify `AGENTS.md` (Area Rules table), `.claude/rules/ai-chat.md`, `.claude/rules/jobs-sync.md` (the cleanup bullet)
- Test: `apps/web/lib/__tests__/inbox-gmail-connect.test.ts` if it asserts the old copy; `apps/web/lib/__tests__/repo-docs.test.ts`

- [ ] **Step 1: Connect screen copy (F2).** Product copy, so use these strings.
  - The intro paragraph (`:80-84`), keeping its last two sentences about IMAP, Microsoft 365 and a dedicated address: "Connect an existing email account so {APP_NAME} can show mail about your job search and send your replies. {APP_NAME} reads the sender and subject of new mail. It downloads a message only when the sender is a hiring or scheduling service, or a company you applied to or saved. When this site has an AI provider set up, it keeps the message only when the AI labels it as about your job search. Without one, it keeps every message it downloads. It keeps nothing from your other mail. When you connect, {APP_NAME} looks at the 500 newest messages from the last 180 days. It does not read older mail."
  - List item 4 (`:195`): "{APP_NAME} checks new mail over IMAP and sends from your account over SMTP. The text of a downloaded message may go to the AI provider this site uses, to label it. Job mail is deleted 180 days after it arrives, and mail linked to an application you still have open is kept until that application closes. Your password is encrypted at rest. Disconnect anytime to delete the stored mail."
- [ ] **Step 2: Privacy page.** Replace the "A connected mailbox" bullet (`privacy.mdx:20`) with: "**A connected mailbox,** if you connect one: its address, the names of its mail servers, an encrypted app password or sign-in token, and the mail about your job search. We read the sender and subject of new mail and download a message only when the sender is a hiring or scheduling service or a company you applied to or saved. When the site has an AI provider set up, we keep a downloaded message only when the AI labels it as about your job search. Without one, we keep every downloaded message. From other mail we keep nothing but a count of how far we have read. Kept mail is deleted 180 days after it arrives, or when its application closes if that application is still open then. Disconnecting deletes all of it." In `services.ts`, add to the `anthropic` and `openrouter` sentences that the service receives the text of job mail from a connected mailbox, to label it.
- [ ] **Step 3: Operator docs.**
  - `SELF_HOSTING.md`: the sync reads headers first and stores job mail only. With neither `ANTHROPIC_API_KEY` nor `OPENROUTER_API_KEY` it stores the mail that passes the sender check without a label. With a key set and the model failing, the sync stops at the first unlabelled message and retries it on the next run; it never stores that mail unlabelled. When the model answers but its reply cannot be read on the same message three runs in a row, the sync skips that message without storing it and logs its UID. Retention runs in `POST /api/cron/cleanup` whatever `JOBS_CLEANUP_MODE` says, so a deployment that never schedules the cleanup keeps mail forever. After upgrading from a release before this one, run `POST /api/cron/inbox-prune` with `{"mode":"dry-run"}`, read the counts, then with `{"mode":"delete"}` until `done`.
  - `CRON_ENDPOINTS.md`: the inbox sync's `skipped` count, and the prune route as manual and unscheduled.
  - `deviations.md`: one row. Upstream stores every synced message and moves stages from a keyword label. This fork stores job mail only, labels it with Haiku, deletes it after 180 days and never moves a stage.
- [ ] **Step 4: Agent rules.** Create `.claude/rules/inbox-sync.md` with `paths:` `apps/web/lib/inbox*.ts`, `apps/web/lib/mail.ts`, `apps/web/app/api/inbox/**`, `apps/web/app/api/cron/inbox-prune/**` and `packages/ai/src/inbox/**`. Give it one bullet per invariant, each with its why and its test:
  - Headers first, and nothing stored for mail that fails the sender check or is labelled `other`.
  - The watermark, saved after every chunk, the first sync's newest-500 window, the UIDVALIDITY restart, and the fallback key that holds no UID.
  - A configured model that fails to answer stops the walk. Mail is stored unlabelled only when no model is configured. A reply that never parses on one message is skipped on the third run in a row, counted in `email_accounts.label_failures`, and an outage never counts.
  - Logs carry an error's code or name, never its message: a Drizzle message holds the row's values.
  - `NON_COMPANY_DOMAINS`: a job board's or free-mail domain is never a company domain, in the gate and in `matchJob`.
  - The classifier's route with no free fallback, telemetry off, not billed, and the prompt frozen to the measured wording with the opt-in regression test.
  - Parking only for a failed sign-in or a refused host.
  - The retention rule and its independence from `JOBS_CLEANUP_MODE`.
  - No code path moves a stage from an email.

  Add the file to the table in `AGENTS.md`. In `ai-chat.md`, name the classifier beside the CV parser as a model call that is not billed, and add `classifyInboxEmail` to the untrusted-content list. In `jobs-sync.md`, extend the cleanup bullet with the mail rule.
- [ ] **Step 5: Run** `pnpm test --selectProjects web-lib --testPathPatterns "repo-docs|inbox"` and `pnpm lint`. Expect PASS.
- [ ] **Step 6: Commit** `docs(inbox): say what a connected mailbox takes and how long it is kept`.

The copy as shipped differs from Steps 1 and 2, to match the gate and the amended decisions. Connect screen intro: "It downloads a message only when its sender or reply-to address is a hiring, scheduling or document-signing service or a company you applied to or saved, when its sender or subject names one of those companies, or when it is a LinkedIn or Indeed application or InMail notice." List item 4 says job mail "is deleted 180 days after it reaches your mailbox" and "Replies you send from {APP_NAME} are kept until you disconnect." The privacy bullet says the same, with "Kept mail is deleted 180 days after it reaches your mailbox". The `privacy bullet` block in `apps/web/lib/__tests__/inbox-gate.test.ts` pins one case per reason. The rule file's classifier bullet says a proxy refusal counts toward the skip.

### Task 12: Review, a real-mail check, release

- [ ] **Step 1: Local checks.** `pnpm lint`, `pnpm check-types`, `pnpm test`, and the whole local E2E suite (`scripts/e2e-local.sh`). Run the `security-reviewer` subagent on the diff, then a whole-change review on a different model. Fix confirmed findings.
- [ ] **Step 2: The owner's real-mail check, before the tag.** Skipped by owner decision 2026-12-11: not run before the combined release of plans 1 to 3. The measurements never saw a body longer than 388 characters, and real applicant-tracking mail is longer and mostly HTML. On a local stack with a throwaway database and an AI key:
  1. The owner connects their own iCloud mailbox and runs a sync.
  2. The owner compares the Inbox with the mailbox for the last 180 days and notes each job email that is missing, each stored email that is not job mail, and each wrong label. For every stored email whose body is longer than 4,000 characters, the owner also checks the label.
  3. Run `select count(*), max(length(body_text)), count(*) filter (where body_html is not null and direction = 'inbound') from email_messages`. Expect a maximum of at most 20,000 and a last count of 0.
  4. Run a second sync. Expect `stored: 0` and no new rows.
  5. Record the counts in this plan's Background, without subjects or senders. A wrong label at high confidence on `offer`, `rejection` or `interview` is reported to the owner before any tag: plan 2 builds on that label.
- [ ] **Step 3: Release.** The owner's yes to push. CI green, E2E included, on the last code commit. The owner's yes to tag. Tag that commit by SHA with the next patch version (`git tag -s`), after `gh run list --workflow ci.yml --event push --commit <sha>` shows a finished green run. Never tag a docs-only commit: it has no CI run. Read "The image" in `docs/internal/SELF_HOSTING.md` first.
- [ ] **Step 4: After the release.** Production needs no data step and no new environment value. Tell the home-cluster and washplant coordinators the release is out, that it has no new settings, and that the cleanup cron now also deletes old inbound mail. Mark this plan Finished and move it to `plans/completed/` in a docs commit after the tag, fixing every `git grep` hit on the old path.

## Not in this plan

- **F21, linking mail that arrived before the user applied.** Skipped. The sender check stores little mail from a company before the user applies to it or saves it, so few rows would gain a link. The link would have to be written inside the apply tool's transaction, under the locking rules of `.claude/rules/database.md`. Plan 2 works on that side of `applications` and can add it with its suggestion if the owner wants it.
- **Status suggestions, approve and decline** (F3, F22): plan 2.
- **Send validation, Reply-To and threading on send, the chat inbox tools, token revocation, host-guard ranges** (F7, F9, F11 to F13, F15, F23 to F25): plan 3. This plan stores `reply_to`, `in_reply_to` and `references_header` so plan 3 can use them.
- **Inbox filter chips, fixing a wrong job link by hand, an AI inbox summary:** out of scope by the owner's decision.

## Review record

Cross-review 2026-12-11 (Opus, high): 15 findings, applied.

Second review 2026-12-11 (Fable, then each claim re-checked against the code at `a681717`): 14 findings.

- Applied: the watermark reset on reconnect (Task 6), the prune limited to unlabelled rows and its `no-model` body cut (Task 9), `{ uid: true }` as the fetch and search options argument (Task 5), the "could not be labelled" message for a held-up mailbox (Task 6), the `providerOptions` type (Task 2), the cron-sync tests in their own file and the prune route's segment exports (Tasks 7 and 9), the ordered companies query (Task 6), the References header read from a `Buffer` (Task 5), `uid` null above the `integer` range (Task 6), a 20-second timeout on each classifier call (Task 2), the order of work inside `runCleanup` (Task 8), `updatedAt` on every return and the watermark guard (Task 6).
- Not applied at first, then applied by the owner's decision (amended decision 2, change A): retention keyed on the received time instead of the Date header. The fallback key still hashes the Date header first, so its stability (Review Focus 2) is unchanged except for mail with no Date header. Not applied: one IMAP connection per run instead of per chunk. `fetchTextBodies` is called only for a chunk with mail that passes the sender check, and the prototype measured 5 to 6 percent of non-job mail passing it, so many chunks open no connection. Revisit if the real-mail check in Task 12 shows a provider refusing logins.
- Settled by the owner: a message whose reply never parses is skipped on the third run in a row (decision 7, Tasks 1, 2, 6 and 9). An outage does not count toward it.

Self-review 2026-12-11 against the owner's decisions and findings F1 to F21:

- **Coverage.** F1, F5, F17: Tasks 5 and 6. F2: Task 11. F4, F14, F6: Task 6. F16: Task 5. F18: Task 7. F8: Task 10. F10: Task 8. F19, F20: Tasks 2, 3 and 6. F21: not done, with the reason above. Decisions 1 to 7 map to Tasks 4 to 6, 8, 6, 2 and 3, 2, 6, and 1, 2, 6 and 9.
- **Names.** The shared names in Global Constraints match the tasks that produce and consume them.
- **Not verified here.** That `simpleParser` returns text for an HTML-only message and for a source cut at `BODY_MAX_BYTES` (Task 5's tests decide it). How iCloud answers a `SINCE` search over a large folder (Task 12's real-mail check). Whether any E2E spec reads the inbox routes (Task 7, Step 3).

Final reviews 2026-12-11 (a security review and a whole-branch review): no Critical or High finding. Fixed in one wave: every run writes `updatedAt` first and the IMAP connection, LOGOUT included, closes at the run's deadline; From and Subject cut to 1,000 characters for the classifier; the prune clears a legacy label on an unparseable reply; a blank Message-ID gets the fallback key; the copy names document-signing services and InMail notices. Not in the wave: generic 400 and 403 answers still never count toward the skip (amended decision 7), so an unknown content-specific 4xx can hold one mailbox, which then shows "could not be labelled".
