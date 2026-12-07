---
paths:
  - "packages/ai/**"
  - "apps/web/app/api/ai/**"
  - "apps/web/app/api/chat/**"
  - "apps/web/app/*/dashboard/**"
  - "apps/web/components/chat/**"
  - "apps/web/components/canvas/**"
  - "apps/web/components/layout/chat-shell.tsx"
  - "apps/web/lib/chat-*.ts"
  - "apps/web/lib/deep-link.ts"
  - "apps/web/hooks/use-canvas-sync.ts"
  - "apps/web/hooks/use-chat-persistence.ts"
  - "apps/web/hooks/use-realtime-jobs.ts"
  - "apps/web/lib/api-schemas.ts"
  - "apps/web/lib/__tests__/chat-*.test.ts"
  - "apps/web/lib/__tests__/dashboard-deep-link.test.ts"
---

# AI chat and tools

## Flow

1. Client: `ChatShell` (`apps/web/components/layout/chat-shell.tsx`) renders `ChatPanel` at layout level (left). `apps/web/app/(dashboard)/dashboard/page.tsx` renders the canvas (`DashboardCanvas` or `JobsCanvas`, right) and registers its tool-result callback with `ChatContext`.
2. Route: `apps/web/app/api/ai/chat/route.ts` authenticates, applies rate limits, resolves the model and the credit key together with `getModelWithSelection()`, and streams. Credits are metered on the model actually served, never on the saved `aiModel` string. BYOK calls are not metered, and nothing is metered while payments are off (there are no credits to buy). Test: `apps/web/lib/__tests__/chat-route.test.ts`.
   The route passes `req.signal` as `abortSignal`, so Stop or a client disconnect aborts the provider call. Metering stays in `onFinish`, which the SDK still calls after an abort for the finished steps; never also meter in `onAbort`, which would bill the turn twice. The chat's own steps of a turn stopped before its first step finishes are not metered: the SDK skips `onFinish` with no finished step, and the provider reports usage only when a step ends. A tool's model call that finished before the Stop is still billed (Tool model calls, below). Test: the disconnect case in `packages/ai/src/agents/orchestrator-metering.test.ts`.
3. Model router (`packages/ai/src/model-router.ts`): picks the model from subscription tier and user preferences. BYOK users get direct Anthropic. Platform users go through OpenRouter when configured, else direct Anthropic. The free tier defaults to Sonnet 5.5 and the paid tier to Opus 5.5. Haiku is Claude Haiku 5.5 (`claude-haiku-5-5`): a free-tier pick, the fallback for a non-Anthropic route with no OpenRouter key, and the CV parser's model. A saved Haiku 4.5 key resolves to it through `LEGACY_MODEL_KEYS` (`packages/plugin/src/index.ts`), tested in `model-router.test.ts`.
4. Orchestrator (`packages/ai/src/agents/orchestrator.ts`): `streamText()` with the tools registered in its `tools` object, at most 5 agentic steps a turn (`MAX_AI_STEPS_PER_TURN`).
5. Supabase Realtime pushes new jobs from background sync tasks to the canvas (`useRealtimeJobs`, 3 reconnect attempts with exponential backoff).

## Tool model calls

- Every tool that makes its own model call gets the orchestrator's `toolModel`, never the bare `model`: `toolModelForTurn` (`packages/ai/src/tool-model.ts`) wraps it so each call is billed when it finishes, on the same terms as the chat (not BYOK, payments on, no free fallback answered), and the turn's `abortSignal` cancels it. A new tool with a model call takes the injected `model` too.
- Billed per call, not in `onFinish`: a turn stopped while a tool runs may never reach `onFinish`. Only `wrapGenerate` bills, because the tools call `generateObject`. A streaming tool call would go unbilled.
- The scheduled batch evaluation (`packages/triggers/src/work/batch-evaluate.ts`) bills through the same wrapper and applies the chat route's credit gate first: the monthly grant, and with `CREDITS_ENFORCED=true` a 402 (`CronInputError`) at zero balance before any evaluation. CV parsing is not billed.
- Without paid access, `evaluateJob` and each job of `batchEvaluate` count against `checkEvaluationLimit` (`EVALUATIONS_FREE_PER_DAY`, 10 a day). A batch evaluates the jobs counted before the first refusal and reports `skippedOverLimit`. `draftCoverLetter` shares the weekly limit with `generateCoverLetter`.
- `POST /api/user/recommended-jobs/evaluate` (Best for me automatic evaluation, on only when `preferences.autoEvaluateBestForMe` is true) evaluates up to `BATCH_EVAL_MAX_CONCURRENCY` top unscored jobs through `runBatchEvaluate` inside `after()`, so it is billed and credit-gated the same way. Each job counts against `checkAutoEvaluationLimit` (20 a day) and, without paid access, `checkEvaluationLimit`; both are spent when a job is picked. One run per user per pod (a module `Set`, marked before the first await, cleared on every early return and when the run settles). Test: `apps/web/lib/__tests__/recommended-jobs-evaluate-route.test.ts`.
- Tests: `packages/ai/src/tool-model.test.ts`, `packages/ai/src/agents/orchestrator-tool-limits.test.ts`, the billing block in `packages/triggers/src/work/funnel-and-batch.test.ts`.

## Canvas sync

- `ChatPanel` hands each tool output to `useCanvasSync`, which updates the jobs canvas.
- `takeNewToolOutputs` (`apps/web/lib/chat-tool-outputs.ts`) picks each tool part once, when it reaches `output-available`, never a preliminary output. A session loaded from history is not replayed.
- Never forward `toolCall.input` from useChat's `onToolCall`. The AI SDK calls it when the input arrives, before the server runs the tool, so it holds the model's arguments. Forwarded as a result, a searchJobs call emptied the canvas and a favoriteJob call cleared the heart.
- The canvas moves a heart only for a boolean `favorited`. The `favoriteJob` tool's error and signed-out results carry none.
- A searchJobs result with an `error` (the free-tier daily limit, a database error) leaves the job list as it is.
- Test: `tests/e2e/authed/chat-canvas-sync.authed.spec.ts` stubs the chat stream, checks the job card shows and that a refused search keeps it.

## Tool approval

- `applyJob`, `submitAnswers` and `createAlert` run only after the signed-in user presses Approve. Each sets `needsApproval: true` in its own definition (`packages/ai/src/tools/`), and the orchestrator spreads it through. A new chat tool that applies, submits, sends or creates something for the user sets it too.
- Why: the model reads job postings, company pages and the user's email, and text in them can ask it to call a tool. "Requires user approval" in a tool description stopped nothing.
- The AI SDK stops at a `tool-approval-request` and never calls `execute`. useChat's `sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses` resends the chat once the card is answered, and the SDK runs the call (Approve) or tells the model `execution-denied` (Deny).
- `experimental_toolApprovalSecret` signs each request over its approval id, call id, tool name and input. The key is HKDF of `BETTER_AUTH_SECRET` with the label `assay:tool-approval:v1`, so rotating that secret rotates it. An approval with changed input, no signature or another call's signature throws `InvalidToolApprovalSignatureError` before any tool or model call. With `BETTER_AUTH_SECRET` unset (unit tests only: startup requires it) approval is still required and nothing is signed.
- `ChatMessages` shows a tool part by state from `TOOL_PART_DISPLAY` (`apps/web/components/chat/tool-labels.ts`): `approval-requested` is the Approve/Deny card, which shows the full input being approved (each answer, the cover letter text, or the raw input for a tool without its own layout), since the signature binds exactly that input and text in a posting or email can write it; `approval-responded` a running chip, `output-denied` a declined chip.
- While the last message holds an unanswered card (`hasPendingApproval`, `apps/web/lib/chat-tool-outputs.ts`), ChatPanel disables the input, `handleSend` sends nothing and a `?m=` auto-send only pre-fills. The SDK refuses a user message after a tool call with no result (`MissingToolResultsError`), so the chat would answer "An error occurred." until the card was answered. A card answered whose reply never came (the continuation failed, was refused with a 429, or was stopped) leaves an `approval-responded` call with no result, which the SDK refuses the same way: `handleSend` and the `?m=` auto-send first drop such calls from the last message (`dropAbandonedApprovals`), so the call is abandoned and the model never hears of it. A message with an approval not yet settled (`hasUnsettledApproval`) is held back from saving, because each message is saved only once. A reload loses an unanswered card (restore drops tool parts), so nothing runs.
- The continuation request uses up a capped user's daily message like any other. The SDK checks no signature on a denial, so a made-up denial gets a model turn, and a signed approval can be sent again. Every capped user is refused these three tools anyway (`hasPaidAccess`).
- Tests: `packages/ai/src/agents/orchestrator-approval.test.ts` (stops, approve, deny, tampering, the made-up denial), `apps/web/lib/__tests__/chat-messages-approval.test.ts`, `chat-panel-approval.test.ts` and the approval block in `chat-route.test.ts`, and `tests/e2e/authed/chat-tool-approval.authed.spec.ts`.
- `APPROVAL_PROMPT_NOTE` (`packages/ai/src/prompts.ts`) is appended to every orchestrator prompt, the one stored in Langfuse too. It tells the model to call an approval-gated tool directly, without confirming in text first (the card already asks), and not to call it again after a denial unless the user asks again. Only the user's own message counts as asking. The gated tools' descriptions say the user approves on a card, not "REQUIRES USER APPROVAL". The AI SDK docs recommend that second instruction. It names `APPROVAL_GATED_TOOLS`. Test: `packages/ai/src/prompts.test.ts` fails when that list differs from the tools that set `needsApproval`, or when the default prompt says to confirm in text again.
- `packages/ai/src/policy/require-approval.ts` (`approval_gates`) is a separate gate for the apply-copilot flow and is not wired to the chat.

## Untrusted content

- Third-party text a model reads goes through `untrusted(text, source)` (`packages/ai/src/policy/untrusted.ts`), after any length slice: the job description in the evaluator and drafting prompts, the company description in companyDeepDive, each email body getInboxThread returns and each snippet getInboxThreads returns. The tag's id is random per call, so the text cannot close it.
- `UNTRUSTED_CONTENT_RULE` is appended to every `generateValidatedObject` system prompt and, by `finishOrchestratorPrompt`, to every orchestrator prompt, the Langfuse one too. It lowers the odds; the tool approval gate is the control.
- Inbox "Draft with AI" sends `msg-<id>` of the thread's newest message and the job id, and the chat reads the thread with getInboxThread. Pasting the body made a stranger's email the user's own message, and the thread key is the sender's subject lowercased, so it stays out too. getInboxThread reads a `msg-<id>` key as that message's whole thread (by id alone when it has no subject, which is how the web inbox and getInboxThreads list one) and returns the newest 20 messages, oldest first. getInboxThreads wraps each snippet.
- `detectTaxonomy` lets the title decide the family and archetype; the description only breaks ties or decides when the title matches nothing. A planted "software engineer" note in a nurse posting used to save the evaluation as Software Eng.
- Tests: `policy/untrusted.test.ts`, `structured/generate.test.ts`, `prompts.test.ts`, `tools/inbox-tools.test.ts`, the job-description cases in `tools/drafting-skills-wiring.test.ts` and `tools/evaluate-job-comp.test.ts`, `evaluation/taxonomy.test.ts`, and `apps/web/lib/__tests__/inbox-view.test.ts`.

## Scoring factors

- The ten factors' keys, plain names, descriptions, default weights and the model-facing definitions in the evaluation prompt all come from `EVALUATION_DIMENSIONS` (`packages/utils/src/evaluation-dimensions.ts`). `DEFAULT_DIMENSIONS` (`scoring.ts`) and `learnPreference`'s key list are derived from it. Keys and default weights are stored data and never change; a reworded `prompt` line moves scores. `north_star` scores against `preferences.targetRoles` (the prompt's `Target roles:` line), else the headline from `candidateHeadline` (`packages/ai/src/tools/candidate-headline.ts`): the Profile's `users.headline`, else the CV's. Best for me's title signal reads the same function, so the two never disagree; the prompt's `Headline:` line never falls back to `roleLevel`, which has its own line. The fingerprint hashes `targetRoles` only when it lists a role, so users without one (or with the chat's `[]`) kept theirs. Tests: `tools/candidate-headline.test.ts`, `packages/utils/src/evaluation-dimensions.test.ts`, the definitions case in `tools/evaluate-job-skills.test.ts`.
- `cvSkillOverlap`, the cover letter's and interview prep's matching skills compare through `jobSkillMatches` (`packages/utils/src/skill-terms.ts`): case, separators and a bracketed alias never matter (`Node.js` = `node-js`, `Generative AI (GenAI)` = `GenAI`). About 9 in 10 postings list no skills. For those the prompt's baseline line says so, names the candidate's skills the title or the shown description slice mentions (`textMentionsSkill`), and tells the model to judge `cv_match` from the description. Before 2026-12-07 it printed a 0% baseline, which the `cv_match` definition told the model to anchor on. Tests: the `cvSkillOverlap` cases in `evaluation/scoring.test.ts`, the baseline cases in `tools/evaluate-job-skills.test.ts`, `tools/generate-cover-letter.test.ts`, `tools/interview-prep.test.ts`.

## Deal-breakers

- `evaluate-job` lists the user's saved `preferences.dealBreakers` in its prompt, and the model answers `dealBreakerHits` (breaker plus a quote) in the same call. With none saved, the prompt differs only by its last line, which asks for an empty list.
- `verifyDealBreakerHits` (`packages/ai/src/evaluation/deal-breakers.ts`) keeps a hit only for a saved breaker (stored in the user's spelling) whose quote, at least 8 characters after normalising, is in the job's own text: title, company, company industry, location, salary and the description slice. Both sides fold case, whitespace, NFKC forms, curly quotes and primes to `'` and `"`, and the dashes U+2010 to U+2015 and U+2212 to `-`, so a model that types a straight apostrophe for the posting's curly one still matches. The untrusted tag and the Work mode line never count: the server derives the work mode (`workModeOf`), so a quote of it is not the posting's text. It keeps one hit per breaker and at most 10, and drops a quote over 300 characters or a breaker over 200 (the stored block's caps). No retry for a dropped hit; `runEvaluateJob` logs one `console.warn` with the job id and the count dropped, never the quotes.
- A missing, non-array or oversized `dealBreakerHits` never fails an evaluation: the field preprocesses anything but an array to `[]` and has no length caps, because `runValidatedGeneration` throws after one retry and the `openrouter/free` fallback ignores strict output. The JSON schema the provider gets still lists it in `required`, with no `default`.
- `assembleEvaluation` maps a hit job's score5 onto [1, 3.4] (`1 + (s - 1) * 0.6`), so every such job is `not_recommended` and capped jobs keep their order. `blocks.dealBreakers` keeps the hits and the score before the cap. Funnel analytics and snapshots read that score (`uncappedEvaluationScore`, `packages/db/src/schema/evaluations.ts`); recommended-jobs ordering reads the capped `score`.
- `blocks.inputFingerprint` is the sha256 of the inputs the evaluation read (`evaluationInputFingerprint`, `packages/ai/src/evaluation/fingerprint.ts`). `GET /api/user/recommended-jobs` compares it with the user's current one and returns `fitStale` per job (null when unscored, one `users` read per request); a missing fingerprint is stale, because those rows predate fingerprints and deal-breakers. Both that route and `runEvaluateJob` select the inputs through `evaluationInputColumns` (same file), which includes `users.headline`; the fingerprint hashes it only when it is a non-blank string, so users without a Profile headline kept their fingerprint when it became an input (2026-12-07). Nothing re-evaluates on its own. A new preference read by `runEvaluateJob` goes into the fingerprint's key list.
- `evaluationLlmPartSchema` omits the server-attached blocks (`legitimacy`, `dealBreakers`, `inputFingerprint`), so the model has one optional field. @ai-sdk/anthropic sends a schema as native structured output only with no open object and at most 10 optional properties, and Claude answers 400 to a `minItems` above 1.
- `DEAL_BREAKERS_PROMPT_NOTE` (`prompts.ts`) tells the chat to name each hit with its quote and the score without it, and to apply a searchJobs filter a deal-breaker maps onto and say so, never leaving results out silently. "No on-site work" maps onto `workModes: ["remote", "hybrid"]` and "remote only" onto `isRemote`; `workModes` (remote or hybrid only, since an on-site filter would hide nearly every job) wins over `isRemote` and leaves out postings that state no mode, which the model says. The note is appended to the Langfuse prompt too, so changing it needs no republish. Test: `tools/search-jobs.test.ts`.
- Tests: `evaluation/deal-breakers.test.ts`, `evaluation/assemble.test.ts`, `evaluation/fingerprint.test.ts`, `tools/evaluate-job-deal-breakers.test.ts`, `structured/schemas/evaluation.test.ts` (the provider-schema guard), `tools/funnel-analytics.test.ts`, `prompts.test.ts`, `packages/triggers/src/work/funnel-and-batch.test.ts`, and `apps/web/lib/__tests__/recommended-jobs-route.test.ts` and `evaluation-card-deal-breakers.test.ts`.

## System prompt

- Prompts live in Langfuse with local fallbacks. Edit the orchestrator prompt in the deployment's Langfuse project (name `orchestrator-system`, label `production`) or locally in `packages/ai/src/prompts.ts`. A stored prompt reaches the model as written: nothing rewrites the app name in it, so a copy carrying upstream's "Hust" would ship that brand. When the prompt is missing, the server logs `Failed to fetch prompt, using default` and serves the local text.
- `getOrchestratorPrompt` passes every orchestrator prompt, the default and the one stored in Langfuse, through `finishOrchestratorPrompt`, which applies `withPaymentsNote` (`payments.ts`), then the untrusted-content rule, then the approval note, then the deal-breakers note, and last `withGroundingRule`, which appends `GROUNDING_PROMPT_NOTE` once.
- The grounding rule: never name a job, company, salary or result count that no tool returned in the conversation (unless the user said it), never say a search ran unless searchJobs was called, and say so when a tool cannot be called. Guideline 9 of the default prompt says the same.
- Why (T-3015): when platform credits ran out, the free fallback model (`openrouter/free`, `credit-fallback.ts`) skipped searchJobs and listed 50 made-up roles with companies and salaries as search results.
- The rule forbids inventing results without forcing a tool call: `streamText` sets no `toolChoice`, and general advice needs no tool.
- Test: `packages/ai/src/prompts.test.ts` covers the default prompt, a stored prompt and a failed fetch.

## Organization AI config

For a member of an organization with an active AI config, the chat route passes the org's custom system prompt, temperature and max tokens to `createOrchestratorStream`.

- The custom prompt is appended after the base prompt under an `Organization instructions:` heading. It never replaces the base prompt.
- Temperature is sent to the model only when the org set it. @ai-sdk/anthropic drops it with a warning for the Claude 5.5 models, so there it has no effect.
- Max output tokens default to 8,192 (`DEFAULT_MAX_OUTPUT_TOKENS`) when the org set none, on every route. Without it @ai-sdk/anthropic 3.0.146 asks for 128,000 on direct Anthropic (BYOK, or the platform with no OpenRouter key). The CV parser sets the same 8,192. Test: `orchestrator-org-config.test.ts`.
- On Hust's platform key the org's max tokens can only lower the 8,192-token output cap (`DEFAULT_MAX_OUTPUT_TOKENS` in `credit-fallback.ts`), never raise it. BYOK calls get the org value as set.

## Chat request bounds (`POST /api/ai/chat`)

- `chatRequestSchema` (`apps/web/lib/api-schemas.ts`) takes only `user` and `assistant` messages. A client `system` message gets 400, because the AI SDK would turn it into a system instruction beside the base and org prompts.
- A user message may carry only text parts. A file part would hand the model a URL or `data:` payload.
- At most `MAX_MESSAGES_PER_REQUEST` (100) messages and `MAX_CHAT_PAYLOAD_CHARS` (500K) characters.
- The 500K cap measures each message as `JSON.stringify(parts ?? content)`, so reasoning parts and tool inputs and outputs count, not text parts only. A searchJobs turn with 25 results is about 35K chars, so about 14 such searches fit in one request (the tool allows up to 50 results).
- The route counts with `chatMessagePayloadChars` (`apps/web/lib/chat-history-window.ts`) and ChatPanel's `trimChatHistory` uses the same measure, so the two never disagree.
- ChatPanel's `DefaultChatTransport` has a `prepareSendMessagesRequest` that sends only the newest messages that fit both caps through `trimChatHistory`, starting on a user message, and keeps `id`, `trigger` and `messageId`. Without it, after about 50 turns or about 14 searches every send answered 400 and Retry sent the same list again (T-3004: the client used to cut by count only).
- Only a newest user turn that is over the cap by itself is still sent. The route answers it 400 with `details: { limitType: "payload" }`, and `classifyChatError` (`apps/web/lib/chat-error.ts`) shows the server's message under "This chat is too large to continue" with no Retry.
- Before `convertToModelMessages` runs, the route rebuilds each user part as `{ type, text }`, drops `providerMetadata` from assistant text parts and removes every `cache_control` / `cacheControl` key from the other assistant parts' metadata. Reasoning details and signatures stay. Reason: `convertToModelMessages` turns a part's `providerMetadata` (a tool part's `callProviderMetadata`) into `providerOptions`, and a client-chosen `cache_control` on the platform key bought one-hour cache writes above the metered base price.
- The route also drops a `__proto__` key and builds the copies with `Object.fromEntries`. `JSON.parse` keeps `__proto__` as an own key, and assigning it set the copy's prototype, so the providers read a `cache_control` through it.
- The route strips these and never answers 400 for them, so normal clients keep working.
- Test: `apps/web/lib/__tests__/chat-route.test.ts`.
- An error during the stream reaches the browser as the `error` part's text from `chatStreamErrorText` (`apps/web/lib/chat-error.ts`): a provider's `APICallError` or the SDK's `RetryError` keeps its message, so a provider 429 still shows "Slow down a moment"; any other error reads "An error occurred.", so server internals stay out. Test: `apps/web/lib/__tests__/chat-error.test.ts`.

## Chat persistence and restore

- `useChatPersistence` saves each message's text only (`extractMessageText`). An assistant turn that had only tool parts (Stop pressed while a tool ran, or a turn that ended on the 5-step limit) is saved with content null.
- `ChatPanel` restores a session through `restorePersistedMessages` (`apps/web/lib/chat-restore.ts`), which leaves out rows with no text and any `system` or `tool` row. useChat sends every message it holds with the next one, and `chatRequestSchema` refuses both, so one such row made every later message in that conversation answer 400.
- `GET /api/chat/sessions/[id]/messages` returns a session's newest 500 rows, oldest first. A turn's user and assistant rows are saved in one INSERT and share `created_at`, so the route breaks ties on `ctid` (save order). Without it, reversing the newest-first list put most answers above their question.
- Tests: `chat-panel-restore-session.test.ts` opens a session through the panel. `chat-history-window.test.ts`, `chat-panel-history-window.test.ts` and `chat-session-messages-route.test.ts` cover the window and the messages route (all in `apps/web/lib/__tests__/`).

## Chat deep links

- `/dashboard?m=<text>` sends its text without a click only for an anonymous trial guest who came through `/try` (which adds `trial=1`). The page waits until `useSession` has loaded and asks `shouldAutoSendDeepLink` (`apps/web/lib/deep-link.ts`).
- Anyone else gets the text pre-filled in the chat input and presses Send. Any page or email can link a signed-in user there, and an auto-sent message would run tools as that user (preferences, alerts, application stages) and use their daily quota.
- `?m=` wins over `?job=`. The `?job=` link still auto-sends its fixed cover-letter prompt.
- Test: `apps/web/lib/__tests__/dashboard-deep-link.test.ts` renders the page and checks both.
- ChatPanel calls `onInitialPromptConsumed` (ChatShell passes `setInitialPrompt(undefined)`) once it has pre-filled a prompt, or inside the 400 ms auto-send timer after `sendMessage`, and an empty prompt resets its last-consumed guard. Without the clear, a second "Evaluate again" or Cover Letter click with the same text sent nothing. Clearing before the timer fires would re-run the effect, whose cleanup cancels the send. Test: `apps/web/lib/__tests__/chat-panel-initial-prompt.test.ts`.

## Keys and tool inputs

- BYOK key safety: when `BYOK_ENCRYPTION_KEY` is absent, the model router detects encrypted ciphertext and falls through to the platform model. It never sends ciphertext as an API key.
- LLM context hygiene: the `getUserProfile` tool strips encrypted API keys from preferences before returning data to the model, and does not select the email. It sends one skills list: `users.skills`, and the CV's `skills` only when the profile has none, because the upload already merges them and the model counted each twice. The drafting tools (tailor-resume, draft-cover-letter, prep-interview, draft-outreach, apply-copilot, negotiation-brief) build their prompt list the same way through `candidateSkills` (`candidate-skills.ts`), which also collapses case variants. Their grounding facts (`assertNoInvented`) and tailor-resume's CV evidence use `allCandidateSkills`, the deduplicated union, so a CV skill the profile lacks (past the merge cap, removed in the editor) still counts. `resumeBuilder` is not a drafting tool: it fills an empty `skills` input with that capped union (profile first), not the profile-only list. `evaluate-job` claims in its prompt the deduplicated union of `users.skills` and the CV's, the same skills `cvSkillOverlap` scores, and lists `preferences.targetSkills` (skills the user wants to use) on a separate interest line that is never a claim. Before 2026-12-07 the prompt read the chat's `preferences.skills` instead, so Profile skills never reached it (`docs/upstream-review/deviations.md`). Test: `evaluate-job-skills.test.ts`. Tool results go into Langfuse traces. Tests: `get-user-profile.test.ts`, `candidate-skills.test.ts` and the wiring case in `tailor-resume-evidence.test.ts`, with the other five drafting tools in `drafting-skills-wiring.test.ts` (all in `packages/ai/src/tools/`).
- Every AI tool Zod schema puts `.max()` on string and array inputs to bound LLM-generated payloads.
- Tools that write `users.preferences`, `user_jobs` or `applications` follow the locking rules in `.claude/rules/database.md`.
