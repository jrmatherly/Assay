# Inbox Status Suggestions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Finished (code) 2026-12-11, `f726c33..74d373e` on `develop`; moved to `completed/` by owner decision before its release. Its release items (Task 8 Step 4) run with plan 3's Task 11. Was: Draft, not started. Written 2026-12-11. Plan 2 of 3 of the Inbox rework. It starts after plan 1 (`docs/superpowers/plans/completed/2026-12-11-inbox-job-mail-sync.md`) has landed. Owner decision 2026-12-11: plans 1 to 3 ship as one release. Plan 1 is built on `develop` (`c1ac637..106781b`), and this plan was checked against that code on 2026-12-11.

**Goal:** An email can suggest a new stage for an application, and the stage changes only when the user presses **Approve**.

**Architecture:** A pending suggestion is two nullable columns on `applications`: the suggested stage and the id of the email that caused it. The sync writes them through `suggestStageFromEmail`. Every stage change, manual or approved, goes through one function, `setApplicationStage`, whose single `UPDATE` also clears the suggestion. The Applications page and the Inbox thread show the suggestion with **Approve** and **Decline**.

**Tech Stack:** Drizzle and Postgres (`db:push`), Next.js 16.4 route handlers, Zod, React 19 with TanStack Query, Jest (ts-jest), Playwright.

**Spec:** No separate spec. The requirements are the owner's decisions of 2026-12-11 and the measured evidence, both in the shared brief `private/research-2026-12-11-inbox-classifier/PLAN-BRIEF.md` (gitignored, so only the owner's checkout has it). The decisions this plan implements are copied below.

## Owner's decisions (2026-12-11)

1. Status changes are suggestions, never automatic. An email can suggest a stage. The user approves or declines. Nothing moves the stage without a click.
2. A suggestion is made only when the classifier answers `confidence === "high"`.
3. With no AI key the mail is stored unlabelled and no suggestion is made.
4. Disconnect and account deletion delete everything the mailbox brought in.
5. No "Approve all". The research found that a batch accept removes the check on each item.

## Background

Code references are as of `106781b`, with plan 1 built, unless a line says otherwise.

- The keyword classifier moved stages wrongly in 26 of 49 cases on the research corpus and 12 of 19 on the held-out set. Haiku 5.5 at high confidence made 69 of 69 correct suggestions over 3 runs and missed 2 of 71 real moves. Even so, the owner chose a click for every change. Plan 1's classifier as built, measured twice: 0 wrong suggestions, 30 of 35 real moves suggested at high confidence on the corpus, 18 of 18 and 17 of 18 held-out (plan 1's Background). So about one real move in seven gets no suggestion.
- Before plan 1 (at `fcfa8da`), `syncAccount` called `advanceApplicationStage` (`apps/web/lib/inbox-sync.ts:133`), which wrote `pipelineStage` with no record of why and no undo. `applications` has `pipelineStage` and `stageChangedAt` and nothing about a cause (`packages/db/src/schema/applications.ts:41-57`).
- Plan 1 removed that call, `advanceApplicationStage` and `apps/web/lib/email-classify.ts`. `apps/web/lib/application-pipeline.ts` now holds only the `PipelineStage` type and `nextStageFor(current, category: InboxCategory)`, and no code calls `nextStageFor` but its test. The hook site is a comment in `storeJobMail` (`apps/web/lib/inbox-sync.ts:153`), the helper `syncAccount` calls for each message it stores. It sits after the insert's `rows.length === 0` return, with `userId`, `jobId` and `classification` (`InboxClassification | null`) in scope, and the new row's id is `rows[0].id`.
- Two code paths change a stage by hand today, each with its own `UPDATE`: `PATCH /api/user/applications/[id]` and the chat tool `updateApplicationStage` (`packages/ai/src/tools/update-application-stage.ts`).
- There is no board. `/applications` (`apps/web/app/(dashboard)/applications/page.tsx`) is a list, and each card shows the stage as a badge. No screen changes a stage: only tests call the PATCH route.
- The Inbox shows a linked job as a bare briefcase icon and a **View job** button (`apps/web/components/inbox/inbox-view.tsx:288,334-340`). It never names the job.
- Production has 0 mailbox rows and no recent stage changes (2026-12-11), so there is no data to migrate.

## Design decisions made in this plan

- **Columns, not a table.** `applications.suggested_stage` and `applications.suggested_email_id`. One suggestion per application needs no second table, and a stage writer clears the suggestion in the same `UPDATE` that sets the stage, so the two can never disagree. A table would need a second statement or a transaction in every writer.
- **The subject is never copied.** The reason shown is the subject of the email row, read through a join. `suggested_email_id` is a foreign key with `ON DELETE SET NULL`, so when the mail goes (disconnect, retention, account deletion) the suggestion stops being pending. A suggestion is pending only when both columns are set. The foreign key nulls only the id, so the two paths that delete mail while its applications stay (disconnect and the retention rule) also null `suggested_stage` on rows whose id went null (Task 3). Account deletion removes the applications themselves. Plan 1 added a third path, the one-off prune (`apps/web/lib/inbox-prune.ts`), which gets no statement of its own: the cleanup's statement has no user filter and runs daily, so it clears what a prune leaves. Until then such a row is not pending, because its id is null.
- **Which application.** The newest application for that user and job whose `status` is not `failed`. `applications_user_job_idx` is not unique, so duplicates can exist (`.claude/rules/database.md`).
- **Which stage.** `nextStageFor` stays as it is:
  - `rejection` suggests `rejected`, except from `rejected` or `withdrawn`.
  - `offer` suggests `offer`, except from `offer`, `rejected` or `withdrawn`.
  - `interview` and `scheduling` suggest `interviewing` only from `saved`, `applied` or `screening`.
  - Every other category suggests nothing.
- **Rejection from `offer` is suggested.** An offer can be withdrawn by the company, and the user approves it anyway.
- **Newest wins.** A later email that suggests a stage replaces the pending suggestion. A later email that suggests nothing leaves it alone. The hook runs only for a newly stored row, so a declined suggestion does not come back on the next sync.
- **A suggestion always matches the current stage.** The sync writes it with a compare-and-set on the stage it read. Every stage change clears it.
- **Approve names the stage the user saw.** The request carries the stage, and the server applies it only when it still equals the pending one. Otherwise it answers 409 and changes nothing.
- **A suggestion does not touch `updatedAt` or `stageChangedAt`.** It is not the user's activity. The list puts applications with a pending suggestion first instead.

## Not in this plan

- A control that sets a stage by hand on `/applications`. None exists today. After **Decline** the user sets another stage through the chat.
- An approval card on the chat tool `updateApplicationStage`. The tool stays a manual change and clears the suggestion. Known gap against decision 1: the chat can read email through its inbox tools, so text in an email could steer the model to call the tool. Plan 3's Task 5 closes it (`needsApproval: true`, an entry in `APPROVAL_GATED_TOOLS` and a card layout in `tool-approval.tsx`), on the tool as this plan's Task 2 leaves it.
- A link from the suggestion to its Inbox thread. The Inbox has no URL for a thread.
- A sidebar count of pending suggestions.

## Global Constraints

- pnpm only. No new dependency. No new environment variable.
- The schema is applied with `db:push`. After the change, run `pnpm db:push` twice against a throwaway Postgres. The second run must report no changes.
- Names from the shared brief, verbatim: `suggestStageFromEmail(userId, jobId, emailMessageId, classification)` (plus `receivedAt`, added 2026-12-11) in `apps/web/lib/application-pipeline.ts`, and `InboxCategory`, `InboxConfidence`, `InboxClassification` from `@ever-hust/ai`.
- No "Approve all", no bulk route, no array of ids in any request body.
- No copy of an email's subject, sender or body outside `email_messages`.
- Email text reaches the screen only as React text, never as HTML.
- Match the surrounding style. Do not run Prettier over whole files. Repo-relative paths only in commits and docs.
- Commit only when the owner asks. Each push and each tag needs its own yes.

## Review Focus

1. **The suggestion changes between render and click.** The user sees "Interviewing" and presses **Approve** after a rejection email replaced it. Expected: 409, nothing applied, the card reloads. Tests in Task 2 and Task 4.
2. **A manual change races the sync.** The user moves the application while the sync is between its read and its write. Expected: no suggestion is written. Test in Task 3 (row-lock case).
3. **The email is deleted while its suggestion is pending.** Expected: the suggestion is gone from both screens and **Approve** answers 409. Tests in Task 2 and Task 4.
4. **Several applications for one job, or a failed one.** Expected: the newest application that is not `failed` gets the suggestion, and a job with no application gets none. Test in Task 3.
5. **A hostile or very long subject** (`<img onerror=…>`, 2,000 characters). Expected: shown as text, cut to 200 characters by the server. Tests in Task 4 and Task 5.

---

### Task 1: Suggestion columns on `applications`

**Files:**
- Modify: `packages/db/src/schema/applications.ts`

**Interfaces:**
- Produces, both nullable:
  - `applications.suggestedStage`: `text("suggested_stage", { enum: [...] })` with the same seven values as `pipelineStage`.
  - `applications.suggestedEmailId`: `integer("suggested_email_id").references(() => emailMessages.id, { onDelete: "set null" })`.
  - `index("applications_suggested_email_idx").on(table.suggestedEmailId)`, so a deleted email does not scan `applications` to null its reference.

- [ ] **Step 1:** Add the two columns and the index. Import `emailMessages` from `./email` (`email.ts` imports only `users` and `jobs`, so there is no import cycle).
- [ ] **Step 2:** Run `pnpm test --selectProjects db` — expect PASS (`unique-constraints.test.ts` still holds).
- [ ] **Step 3:** Run `pnpm db:push` twice against a throwaway Postgres. Expected: the first run adds two columns, one foreign key and one index without a prompt. The second run reports no changes.
- [ ] **Step 4:** Run `pnpm check-types` — expect PASS.
- [ ] **Step 5: Commit** `feat(db): hold a pending stage suggestion on an application`.

### Task 2: One writer for every stage change

**Files:**
- Create: `packages/ai/src/pipeline/set-stage.ts`
- Modify: `packages/ai/src/index.ts` (export both functions beside `isValidStage`), `packages/ai/package.json` (add `"./pipeline/set-stage": "./src/pipeline/set-stage.ts"` to `exports`, beside `./pipeline/stages`: Jest maps any subpath, but `check-types` covers the test files and resolves through `exports`), `apps/web/app/api/user/applications/[id]/route.ts:48-57`, `packages/ai/src/tools/update-application-stage.ts:35-55`, `.github/workflows/ci.yml:250` (add `|stage-suggestion\.integration` to the `--testPathPatterns` of the step that sets `APPLY_JOB_IT_DATABASE_URL`)
- Test: `apps/web/lib/__tests__/stage-suggestion.integration.test.ts` (new), `apps/web/lib/__tests__/route-id-body-parsing.test.ts`, `packages/ai/src/tools/update-application-stage.test.ts`

**Interfaces:**
- Consumes: Task 1's columns.
- Produces:

```ts
// One UPDATE: sets pipelineStage, stageChangedAt and updatedAt, and nulls suggestedStage and suggestedEmailId.
// The WHERE is id and userId. With onlyIfSuggested it also requires suggestedStage = stage and a non-null suggestedEmailId.
// Returns true when a row changed. Throws on a database error.
export function setApplicationStage(
	userId: string, applicationId: number, stage: PipelineStage,
	opts?: { onlyIfSuggested?: boolean },
): Promise<boolean>;

// One UPDATE: nulls both suggestion columns and changes nothing else.
// The WHERE is id, userId, suggestedStage = stage and a non-null suggestedEmailId. Returns true when a row changed.
export function declineStageSuggestion(userId: string, applicationId: number, stage: PipelineStage): Promise<boolean>;
```

- [ ] **Step 1: Write the failing integration test.** Follow `apply-job-duplicate.integration.test.ts`, and import from the subpath `@ever-hust/ai/pipeline/set-stage` as it does (`:50`), not the barrel: opt-in through `APPLY_JOB_IT_DATABASE_URL`, a database name that ends in `_it` or `_test`, the `postgres` default-export mock. Seed one user, one job, one `email_accounts` row, two inbound `email_messages` rows (A and B) and one application at `applied`. Delete the seeded rows in `afterAll`. Cases:
  - `setApplicationStage(user, app, "screening")` → `true`. The row has `pipelineStage` `screening`, a later `stageChangedAt`, and both suggestion columns null, starting from a pending `interviewing` from A.
  - Another user's id → `false`, row unchanged.
  - `onlyIfSuggested` with a pending `interviewing`: stage `offer` → `false` and the row is unchanged. Stage `interviewing` → `true`, the stage is `interviewing` and the suggestion is cleared. With nothing pending → `false`.
  - Pending `interviewing` from A, then delete email A: `suggestedEmailId` is null, and `setApplicationStage(…, "interviewing", { onlyIfSuggested: true })` → `false`.
  - `declineStageSuggestion(user, app, "interviewing")` → `true`. `pipelineStage` and `stageChangedAt` are unchanged and both suggestion columns are null. A second call → `false`. A call with stage `offer` on a pending `interviewing` → `false`, still pending.
- [ ] **Step 2: Run** `APPLY_JOB_IT_DATABASE_URL=<pushed throwaway db> pnpm test --selectProjects web-lib --testPathPatterns stage-suggestion.integration` — expect FAIL (module missing).
- [ ] **Step 3: Implement** `set-stage.ts`, export it from `packages/ai/src/index.ts` and add the `exports` entry to `packages/ai/package.json`.
- [ ] **Step 4: Move both callers onto it and delete their own `UPDATE`.**
  - The PATCH route calls `setApplicationStage(userId, id, body.stage)`. `false` → 404 "Application not found", as today.
  - The chat tool calls it from `../pipeline/set-stage`. `false` → the same "Application not found (or it isn't yours)." result, as today. Change only `execute`: plan 3's Task 5 rewrites the tool's doc comment and description.
  - In `route-id-body-parsing.test.ts`, add `setApplicationStage: jest.fn()` to the `@ever-hust/ai` mock, and rewrite the case "updates for a valid id and stage" (`:186-191`), which expects a 500 from the stub database's `update`: the mock resolves `true` → 200 and was called with `("user-1", 2147483647, "interviewing")`, resolves `false` → 404, rejects → 500, and `mockDbCall` is not called.
  - In `update-application-stage.test.ts`, add one case (the file has no mock today): mock `../pipeline/set-stage`, call the tool with a `userId`, and expect `setApplicationStage` called with `(userId, 1, "applied")` and no fourth argument.
- [ ] **Step 5: Run** the integration test, then `pnpm test --selectProjects web-lib ai --testPathPatterns "stage-suggestion|route-id-body|update-application-stage"` — expect PASS. Run `git grep -n "update(applications)" -- apps packages` — expect exactly three files: `set-stage.ts`, and `submit-answers.ts` and `record-follow-up.ts`, which set no stage. Run `pnpm check-types`.
- [ ] **Step 6: Commit** `refactor(pipeline): change an application's stage through one function`.

### Task 3: The sync suggests a stage

**Files:**
- Modify: `apps/web/lib/application-pipeline.ts`, `apps/web/lib/inbox-sync.ts` (plan 1's hook site, the comment at `:153` in `storeJobMail`), `apps/web/app/api/inbox/account/route.ts` (`DELETE`, `:171`), `packages/triggers/src/work/cleanup.ts` (plan 1's retention rule, the `inboxMailRule` block at `:702-713`)
- Test: `apps/web/lib/__tests__/application-pipeline.test.ts`, `apps/web/lib/__tests__/stage-suggestion.integration.test.ts`, `apps/web/lib/__tests__/inbox-sync.test.ts`, `apps/web/lib/__tests__/inbox-sync-last-error.test.ts`, `packages/triggers/src/work/cleanup.test.ts`

**Interfaces:**
- Consumes: plan 1's `InboxClassification` from `@ever-hust/ai`. Task 1's columns. Plan 1's `classifyInboxEmail` returns `InboxClassifyResult` (`labelled`, `no-model` or `failed`). At the hook site, `storeJobMail`'s `classification` parameter is `result.classification` for `labelled` and null for `no-model`. Mail labelled `other` is never stored, so it never reaches the hook. The sync never reaches the hook on `failed`: it stops the walk, or on the third unparseable run skips the message (plan 1, decision 7), and stores nothing either way.
- Produces:

```ts
// Pure. Null unless classification.confidence === "high" and nextStageFor(current, classification.category) gives a stage.
export function suggestedStageFor(current: PipelineStage, classification: InboxClassification | null): PipelineStage | null;

// Returns the suggested stage when it wrote one, else null. Never throws: it logs `[inbox-sync] suggestion for email <id>: <err.cause?.code ?? err.name>` (never err.message, as plan 1 rules) and returns null.
export function suggestStageFromEmail(
	userId: string, jobId: number | null, emailMessageId: number,
	classification: InboxClassification | null,
	receivedAt: Date | null, // the email's IMAP INTERNALDATE
): Promise<PipelineStage | null>;
```

- [ ] **Step 1: Check the file as plan 1 left it** (true at `106781b`). `nextStageFor`'s `category` parameter is `InboxCategory`, and `git grep -n advanceApplicationStage -- apps packages` finds nothing.
- [ ] **Step 2: Write the failing tests.**
  - `application-pipeline.test.ts`, `suggestedStageFor`:
    - `("applied", { category: "interview", confidence: "high" })` → `"interviewing"`.
    - The same with `"medium"` and with `"low"` → null.
    - `("applied", null)` → null.
    - `("applied", { category: "recruiter", confidence: "high" })` → null.
    - `("offer", { category: "rejection", confidence: "high" })` → `"rejected"`.
    - `("rejected", { category: "offer", confidence: "high" })` → null.
    - `("interviewing", { category: "scheduling", confidence: "high" })` → null.
    - The existing `nextStageFor` cases stay.
  - `stage-suggestion.integration.test.ts`, `suggestStageFromEmail`:
    - Application at `applied`, email A, high `interview` → returns `"interviewing"`. The row has `suggestedStage` `interviewing` and `suggestedEmailId` A. `pipelineStage`, `stageChangedAt` and `updatedAt` are unchanged.
    - Then email B, high `rejection` → the row has `rejected` and B.
    - Then high `application`, and medium `offer` → both return null and the row still has `rejected` and B.
    - `jobId` null → null. `classification` null → null. No write in either case.
    - A job with a `user_jobs` row `favorited` and no application → null.
    - Email received (`receivedAt`) before the application's `createdAt`, high `interview` → null, no write. `receivedAt` null → the guard is skipped and the suggestion is made.
    - Two applications for the job, the newer one `failed` → the older one gets the suggestion. Two that are not `failed` → the one with the later `createdAt` gets it.
    - Row-lock case. A holder transaction locks the application `FOR UPDATE`. Start `suggestStageFromEmail` with high `interview` and wait until one backend waits on a lock (`lockWaiters`, as in `apply-job-duplicate.integration.test.ts`). In the holder, set `pipelineStage` to `interviewing` and commit. Expected: the call returns null and both suggestion columns are null.
  - `inbox-sync.test.ts`: a newly stored inbound row calls `suggestStageFromEmail` once with the user id, the matched job id, the new row's id, the classification and the row's `receivedAt`. A row the insert skipped as a duplicate does not call it. Add a `jest.mock("../application-pipeline", () => ({ suggestStageFromEmail: jest.fn() }))` to `inbox-sync.test.ts` and `inbox-sync-last-error.test.ts` (plan 1 left none: `inbox-sync.ts` does not import that module yet). Without it both files run the real function against their database doubles. `application-pipeline.test.ts` needs no mock: it imports the real module, and the `@ever-hust/db` client connects only on first use.
  - `stage-suggestion.integration.test.ts`: after the disconnect statement below runs for the user, a row whose `suggestedEmailId` went null has `suggestedStage` null, and a row with a pending suggestion from another user's email is untouched.
- [ ] **Step 3: Run** `pnpm test --selectProjects web-lib --testPathPatterns "application-pipeline|inbox-sync"`, `pnpm test --selectProjects triggers --testPathPatterns cleanup` and the integration command from Task 2 — expect the new cases to FAIL.
- [ ] **Step 4: Implement.** `suggestStageFromEmail` returns null at once when `jobId` or `classification` is null. Otherwise:
  1. Select `id`, `pipelineStage` and `createdAt` of the application for `userId` and `jobId` with `ne(applications.status, "failed")`, ordered by `createdAt` then `id`, both descending, limit 1.
  2. Return null when `receivedAt` is set and earlier than the application's `createdAt`: mail from before the application (a first sync reads up to 180 days back) suggests nothing (owner decision 2026-12-11). Compute `suggestedStageFor`. Null → return null.
  3. `UPDATE applications SET suggested_stage, suggested_email_id WHERE id = <id> AND pipeline_stage = <the stage read>`, returning `id`. No row → return null.
  
  At plan 1's hook site in `storeJobMail` (`inbox-sync.ts:153`), replace the comment with `await suggestStageFromEmail(userId, jobId, rows[0]!.id, classification, env.receivedAt ?? null)`. It is inside that function's `try`, after the duplicate return.

  **A stage left without its email.** Add one statement after each delete of mail whose applications stay:
  - `DELETE /api/inbox/account` (`apps/web/app/api/inbox/account/route.ts`, after `db.delete(emailAccounts)`): `UPDATE applications SET suggested_stage = NULL WHERE user_id = <user> AND suggested_email_id IS NULL AND suggested_stage IS NOT NULL`.
  - Plan 1's retention rule in `packages/triggers/src/work/cleanup.ts`: the same statement without the user filter, after the mail delete and before the `mode === "off"` return, so it runs in every mode, through `database.execute` (`CleanupDatabase` has no `update`), with its failure recorded through `fail(...)` like the rule's. Extend that rule's block in `cleanup.test.ts` ("inbound job mail retention ignores JOBS_CLEANUP_MODE") with one case. The rule keeps mail whose application is open, so this statement matters only for an application that turned `failed` and for what the prune deleted.
  Decision 4 says disconnect removes everything the mailbox brought in, and the export reads `applications` (`apps/web/app/api/user/export/route.ts:76-79`, a `select()` of every column, so the export shows both new columns with no change).
- [ ] **Step 5: Run** the same commands — expect PASS.
- [ ] **Step 6: Commit** `feat(inbox): suggest a stage from a high-confidence email`.

### Task 4: Approve and decline route, and the suggestion in the list

**Files:**
- Create: `apps/web/app/api/user/applications/[id]/suggestion/route.ts`
- Modify: `apps/web/lib/api-schemas.ts`, `apps/web/app/api/user/applications/route.ts`
- Test: `apps/web/lib/__tests__/stage-suggestion-route.test.ts` (new), `apps/web/lib/__tests__/stage-suggestion.integration.test.ts`, `tests/e2e/authed/pipeline.authed.spec.ts`

**Interfaces:**
- Consumes: Task 2's `setApplicationStage` and `declineStageSuggestion`.
- Produces:
  - `stageSuggestionDecisionSchema = z.object({ action: z.enum(["approve", "decline"]), stage: z.enum(PIPELINE_STAGES) })` in `api-schemas.ts`, with `PIPELINE_STAGES` from `@ever-hust/ai/pipeline/stages`.
  - `POST /api/user/applications/[id]/suggestion`. Auth `requireSessionUser`, rate limit `authenticated`, id through `parsePositiveIntId`, body through the schema.
    - `approve` → `setApplicationStage(userId, id, stage, { onlyIfSuggested: true })`. `true` → 200 `{ id, stage }`.
    - `decline` → `declineStageSuggestion(userId, id, stage)`. `true` → 200 `{ id, declined: true }`.
    - `false` from either → `apiError("This suggestion is no longer current", 409)`.
  - `GET /api/user/applications`: each application gains `suggestion: { stage: PipelineStage; emailMessageId: number; subject: string | null } | null`. The list is ordered with pending suggestions first, then `updatedAt` descending.

- [ ] **Step 1: Write the failing tests.**
  - `stage-suggestion-route.test.ts`, with the mocks of `route-id-body-parsing.test.ts` and `setApplicationStage` and `declineStageSuggestion` as `jest.fn()`:
    - Id `3000000000` → 400. Id `1.5` → 400.
    - Body `null` → 400. `{ action: "approve" }` → 400. `{ action: "approve-all", stage: "offer" }` → 400. `{ action: "approve", stage: "ghosted" }` → 400. No mock is called in any of these.
    - Approve with the mock returning `true` → 200 `{ id: 7, stage: "offer" }`, and the mock was called with `("user-1", 7, "offer", { onlyIfSuggested: true })`.
    - Approve with `false` → 409.
    - Decline with `true` → 200 `{ id: 7, declined: true }`, and `setApplicationStage` was not called.
    - Decline with `false` → 409.
  - `stage-suggestion.integration.test.ts`, calling the `GET` handler with `../get-session-user` mocked to the seeded user:
    - An application with a pending suggestion from an email whose subject is `<img src=x onerror=alert(1)>` followed by 2,000 `a` → its `suggestion.subject` is the first 200 characters, unescaped. `suggestion.stage` and `suggestion.emailMessageId` match the row.
    - That application is first in the list, ahead of one with a later `updatedAt` and no suggestion.
    - After the email row is deleted → `suggestion` is null.
    - `total` equals the number of the user's applications (the join adds no rows).
  - `pipeline.authed.spec.ts`:
    - `applications[0]` has the property `suggestion`.
    - `POST …/suggestion` with `{ action: "approve", stage: "offer" }` and nothing pending → 409.
    - `POST …/suggestion` with `{ action: "approve-all" }` → 400.
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns stage-suggestion` — expect FAIL.
- [ ] **Step 3: Implement.** In the GET, left join `emailMessages` on `suggestedEmailId = emailMessages.id` and `emailMessages.userId = userId`. Build `suggestion` only when `suggestedStage` and the joined email id are both non-null. Cut the subject with `.slice(0, 200)`. Order by `` sql`${applications.suggestedEmailId} is not null` `` descending, then `updatedAt` descending. Leave the count query as it is.
- [ ] **Step 4: Run** the unit and integration commands — expect PASS. Run `pnpm check-types`.
- [ ] **Step 5: Commit** `feat(applications): approve or decline a suggested stage`.

### Task 5: The suggestion on the Applications page

**Files:**
- Create: `apps/web/components/shared/stage-suggestion.tsx`
- Modify: `apps/web/app/(dashboard)/applications/page.tsx`
- Test: `apps/web/lib/__tests__/stage-suggestion.test.ts` (new; static render with a stubbed `Button`, as `inbox-view.test.ts` does)

**Interfaces:**
- Consumes: Task 4's route and the `suggestion` field.
- Produces:

```ts
export type SuggestionResult = "approved" | "declined" | "stale";
export function StageSuggestion(props: {
	applicationId: number;
	stage: PipelineStage;          // from @ever-hust/ai/pipeline/stages, with STAGE_LABELS
	jobLabel?: string;             // the Inbox passes it; the Applications card already names the job
	reason?: string;               // one line of plain text under the title
	onResolved: (result: SuggestionResult) => void;
}): React.ReactElement;
```

Copy, exact:
- Title without `jobLabel`: `Suggested update: move to {label}`. With it: `Suggested update for {jobLabel}: move to {label}`.
- Buttons: **Approve** and **Decline**. Both are disabled while a request runs.
- Toasts: approve → `Moved to {label}`. Decline → `Suggestion dismissed`. 409 → `This suggestion changed. Showing the latest.` Any other failure → `Could not update the application`.
- The wrapper has `role="group"` and `aria-label="Suggested stage change"`.

- [ ] **Step 1: Write the failing tests** in `stage-suggestion.test.ts`:
  - Stage `interviewing` renders `Suggested update: move to Interviewing` and exactly two buttons, **Approve** and **Decline**. The markup holds no "Approve all".
  - `jobLabel="Engineer at Acme"` renders `Suggested update for Engineer at Acme: move to Interviewing`.
  - `reason='From the email “<b>Hi</b>”'` appears escaped (`&lt;b&gt;`) in the markup.
  - Clicking **Approve** calls `fetch("/api/user/applications/7/suggestion", …)` with method `POST` and body `{"action":"approve","stage":"interviewing"}`. A 200 answer calls `onResolved("approved")`.
  - Clicking **Decline** sends `"action":"decline"` and a 200 answer calls `onResolved("declined")`.
  - A 409 answer calls `onResolved("stale")`. A 500 answer never calls `onResolved`.
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns "stage-suggestion.test"` — expect FAIL.
- [ ] **Step 3: Implement** the component with the theme tokens (`border`, `bg-muted`, `text-muted-foreground`), no raw colours.
- [ ] **Step 4: Use it on the page.**
  - Add `suggestion` to the page's `Application` interface.
  - `ApplicationCard` renders `StageSuggestion` under the location row when `app.suggestion` is set. `reason` is `` `From the email “${subject}”` ``, or `From an email in your inbox` when the subject is null or empty. The line is `line-clamp-1`.
  - The page passes one stable `useCallback` to the cards. `approved` → set that application's `pipelineStage` to the suggested stage and its `suggestion` to null. `declined` → set its `suggestion` to null. `stale` → `handleRetry()`.
- [ ] **Step 5: Run** the test, `pnpm lint` and `pnpm check-types` — expect PASS.
- [ ] **Step 6: Commit** `feat(web): show a suggested stage on an application with Approve and Decline`.

### Task 6: The Inbox thread names its job and shows the suggestion

**Files:**
- Modify: `apps/web/app/api/inbox/messages/route.ts`, `apps/web/components/inbox/inbox-view.tsx`
- Test: `apps/web/lib/__tests__/inbox-messages-route.test.ts` (plan 1's Task 7 created it; extend it), `apps/web/lib/__tests__/inbox-view.test.ts`

**Interfaces:**
- Consumes: Task 5's `StageSuggestion`. Task 1's columns.
- Produces: `GET /api/inbox/messages` (`apps/web/app/api/inbox/messages/route.ts:89` returns `{ threads }` today) answers two more keys beside `threads`. Each comes from its own query, so the message select plan 1 left is not touched.
  - `jobs: Array<{ id: number; title: string; companyName: string | null }>`: the jobs that the returned messages link to. No query when no message has a `jobId`.
  - `suggestions: Array<{ applicationId: number; jobId: number; stage: PipelineStage; emailMessageId: number }>`: the user's applications where `suggestedStage` and `suggestedEmailId` are both non-null, limit 100.

- [ ] **Step 1: Write the failing tests.**
  - `inbox-messages-route.test.ts`, added to plan 1's cases. Extend its mocks first: the `@ever-hust/db` double answers only the chain `select().from().where().orderBy().limit()` and exports only `emailMessages`, and its `drizzle-orm` mock has only `eq` and `desc`. Then: with no linked message the answer has `jobs: []` and the jobs query is not run. With messages linked to jobs 3 and 3 and 5, `jobs` has two entries. `suggestions` holds what the applications query returned.
  - `inbox-view.test.ts`:
    - A thread whose message links to job 3 (`Engineer`, `Acme`) shows `Engineer at Acme` in its list row and in the open thread. The open thread's link to `/jobs/3` contains that text.
    - A job with a null `companyName` shows `Engineer`.
    - A thread with no linked job shows no job line.
    - With a suggestion whose `emailMessageId` is a message of the open thread, the reader renders `Suggested update for Engineer at Acme: move to Interviewing` with **Approve** and **Decline**. A thread that does not hold that message renders no suggestion.
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns "inbox-messages-route|inbox-view"` — expect FAIL.
- [ ] **Step 3: Implement.**
  - The route: add the two queries and the two keys.
  - The list row: replace the bare briefcase (`inbox-view.tsx:288`) with the icon and the job label in a `line-clamp-1` span.
  - The open thread: the **View job** button's text (`:334-340`) becomes the job label, with the same icon and link.
  - The open thread: above the messages, render `StageSuggestion` with `jobLabel` and no `reason` (the open email is the reason). `onResolved` invalidates the `["inbox-messages"]` query for every result.
- [ ] **Step 4: Run** the tests, `pnpm lint` and `pnpm check-types` — expect PASS.
- [ ] **Step 5: Commit** `feat(inbox): name the linked job and show its suggested stage`.

### Task 7: Rules, docs and the deviations row

**Files:**
- Modify: `.claude/rules/database.md`, `.claude/rules/inbox-sync.md`, `docs/upstream-review/deviations.md`, and the docs page where plan 1 describes mailbox data (`apps/docs/src/content/docs/privacy.mdx`; `git grep -n -i "mailbox" apps/docs/src/content/docs` also finds `guide/chat.mdx` and `self-hosting.mdx`)

- [ ] **Step 1:** In `database.md`, add the paths `apps/web/lib/application-pipeline.ts`, `packages/ai/src/pipeline/**` and `apps/web/app/api/user/applications/**` to the frontmatter. Add a section "Stage suggestions" that states:
  - Every stage change goes through `setApplicationStage`, which clears the suggestion in the same `UPDATE`. A new stage writer calls it and never writes `pipelineStage` itself.
  - A suggestion is pending only when `suggestedStage` and `suggestedEmailId` are both set. The foreign key nulls the id when the email is deleted.
  - `suggestStageFromEmail` writes with a compare-and-set on the stage it read.
  - Approve and Decline name the stage and answer 409 when it is not the pending one.
  - No route takes more than one application.
  - Tests: `stage-suggestion.integration.test.ts`, `stage-suggestion-route.test.ts`, `stage-suggestion.test.ts`.
- [ ] **Step 2:** In `deviations.md`, extend the row plan 1 wrote (it starts "The Inbox sync stores the last 40 messages"): upstream moves a stage from an email automatically. This fork stores a suggestion and applies it only on **Approve**. In `.claude/rules/inbox-sync.md`, extend the bullet "No stage moves from an email": the hook in `storeJobMail` calls `suggestStageFromEmail`, which writes only the two suggestion columns, and the bullet's `git grep` check still holds. Point it at the new section in `database.md`.
- [ ] **Step 3:** In the docs page, state in one or two sentences: an email can suggest a stage change, Assay applies it only when you press **Approve**, and disconnecting the mailbox removes pending suggestions. Correct any sentence that says a stage changes by itself.
- [ ] **Step 4: Run** `pnpm test --testPathPatterns repo-docs` — expect PASS.
- [ ] **Step 5: Commit** `docs: stage suggestions from the Inbox`.

### Task 8: Review, browser check and release

- [ ] **Step 1:** Run `pnpm lint`, `pnpm check-types`, `pnpm test`, the integration command from Task 2, and the whole local E2E suite (`scripts/e2e-local.sh`). All pass.
- [ ] **Step 2: Browser check on the dev server (say so in the report).** Insert an `email_accounts` row, one inbound `email_messages` row linked to a seeded job, and a pending suggestion on that job's application, by SQL. Then check at 1366 px and at 390 px (`emulate`, not `resize_page`):
  - `/applications` lists that application first with the suggestion, its subject and both buttons, each at least 44 px high on touch.
  - **Decline** removes the suggestion and leaves the stage badge.
  - After the SQL sets the suggestion again, **Approve** changes the badge and removes the suggestion.
  - `/inbox` names the job in the list row and in the open thread, and shows the suggestion there.
  - With the suggestion changed by SQL to another stage after the page loaded, **Approve** shows the "changed" toast and the card reloads.
  
  Delete the inserted rows afterwards.
- [ ] **Step 3:** Whole-change review on a different model. Fix confirmed findings.
- [ ] **Step 4: No release here.** The owner decided on 2026-12-11 that plans 1 to 3 ship as one release, so this plan pushes nothing, tags nothing and sends no message. Plan 3 starts when Steps 1 to 3 are done. The one tag is plan 3's Task 11, which also needs these from this plan:
  - Task 2's CI change (`stage-suggestion.integration` in `.github/workflows/ci.yml`) first runs on that push, so until then the integration test has run only locally.
  - The release's migrate job adds two nullable columns, one foreign key and one index for this plan. That takes a brief lock on `applications` and `email_messages`, both small.
  - After the deploy, check on production through home-cluster: `select count(*) from applications where suggested_email_id is not null` answers (the columns exist), and `/applications` loads for the owner.
  - The release news to home-cluster and washplant says, for this plan: no new environment variable, one additive schema change.
- [ ] **Step 5:** After that tag, mark this plan Finished and move it to `plans/completed/` in the docs commit that closes the three plans, fixing every `git grep` hit on the old path.

## Review record

Cross-review 2026-12-11 (Opus, high): 15 findings, applied.

Second review 2026-12-11 (Fable, each claim re-checked against the code at `317ee16`): 6 findings, all applied. The rewritten PATCH test case (Task 2), the leftover `suggested_stage` cleared on disconnect and retention (Task 3), the `../application-pipeline` mock added rather than changed (Task 3), plan 3 named as the owner of the chat tool's approval card, the hook text brought in line with plan 1's decision 7, and the log format. Also: the integration test imports the `set-stage` subpath, and the post-deploy check counts `suggested_email_id`.

Third review 2026-12-11 (Fable, against plan 1 as built at `106781b`): line references and the hook site brought up to the built code (`storeJobMail`, not `syncAccount`), the `exports` entry for the `set-stage` subpath added (Task 2), the test-mock notes corrected (Tasks 3 and 6), the prune named as a third path that deletes mail, `.claude/rules/inbox-sync.md` added to Task 7, and Task 8's release steps replaced by a hand-over to plan 3's single release.
