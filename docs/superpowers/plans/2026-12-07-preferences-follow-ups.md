# Preferences Follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Built on `develop` (`b9d9352..6a52031`), not released. Reviewed against the code and production data on 2026-12-07. Builds on the manual job preferences editor (`2026-12-07-manual-job-preferences.md`, on `develop` at `a70e230`, not released). Release notes: the ten scoring factors have new plain names; a new Target roles field; if prod serves the orchestrator prompt from Langfuse, republish it with the target-roles onboarding bullet and the earlier skills bullet (`packages/ai/src/prompts.ts`).

**Goal:** Close the six deferred review findings and two gaps found while researching them, give the ten scoring factors one plain-language source of names, and add a "Target roles" preference so the heaviest factor has something to score against.

**Architecture:** One registry of evaluation dimensions in `@ever-hust/utils` (key, plain label, user-facing description, model-facing prompt line, default weight, source) replaces three hand-kept copies: `DEFAULT_DIMENSIONS`, the evaluation card's `DIMENSION_LABELS` and the prompt's dimension lines. The Profile editor's save becomes a pure decision (`planSave`, a discriminated union) the card only acts on, and both Profile cards read refused saves through one `saveErrorMessage`. `preferences.targetRoles` is a new list preference that the chat, the editor, the evaluation prompt, the fingerprint and Best for me ranking all read.

**Tech Stack:** Next.js 16 App Router, React 19, TanStack Query, Zod 4, Drizzle on Postgres, Jest (Node, static-markup component tests; no DOM library), Playwright.

**Spec:** None separate. The owner's choices on 2026-12-07 are the spec: build "Six fixes + 2 new gaps", "Plain factor names" and "Target roles preference"; leave "Match skills to job titles" for later. The research below is what those choices rest on.

## Research (verified 2026-12-07)

Production (read-only aggregate queries on the `app` database; one user):

| Fact | Value |
| --- | --- |
| Rows `ensureUserPreferenceKeys` would move (`preferences ? 'skills'`) | 0 |
| Users with a duplicate in any preference list | 0 |
| Non-string elements in `users.skills` | 0 |
| `companySizes` outside the enum | 0 |
| Jobs with a non-empty `skills` list | 5,977 of 47,189 (12.7%); 3,291 of 25,552 posted in 30 days |
| Evaluations stored | 0 (renaming factor labels loses no history) |
| Of 25,615 jobs posted in 30 days: with pay / with a job level / with a description over 200 chars | 10,888 (42.5%) / 17,824 (69.6%) / 15,933 (62%) |
| Title-signal reach on those 25,615, by rule | headline, any word (today): 3,550; headline, all words: 0; "Platform Engineer", any word: 8,958 (35%); all words: 722; exact phrase: 416; headline OR "Platform Engineer", any word: 10,163 (40%) |

Code:

1. **Factor names unchecked.** `userPreferencesSchema.evaluationWeights` accepts any key. `resolveWeights` (`packages/ai/src/evaluation/scoring.ts:78`) tests `key in DEFAULT_WEIGHTS`, true for inherited names. Measured: `{"constructor": 100}` gives 11 weights and the ten real ones share 50%, so every fit score halves. Only a direct PATCH from the user's own session reaches it; `learnPreference` filters to known keys.
2. **Factor names are three copies and jargon.** `DEFAULT_DIMENSIONS` labels ("North Star alignment"), the evaluation card's `DIMENSION_LABELS` ("North Star", `apps/web/components/canvas/evaluation-card.tsx:102`) and the prompt's definitions (`evaluate-job.ts:211-217`). "Speed" (time to offer), "Culture" (builder vs bureaucratic) and "Comp" say nothing to a user.
3. **North Star has no input.** It weighs 25%, the most, and the prompt defines it as "alignment to the candidate's stated target role/archetype", but the candidate section sends only the CV headline (or role level) and `roleLevel`. No preference states a target role. Best for me's 35-point title signal also uses the headline.
4. **Startup steps share one `try`** (`apps/web/instrumentation.ts:36-38`). Next.js 16 runs `register` once per server start, before requests (`node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/instrumentation.md:18`). A failed or slow (5 s) jobs-columns check skips the skills move for that start.
5. **Duplicates** can enter through the chat tool, the settings PATCH and the skills move's append. The editor keys chips and checkboxes by value, so a duplicate warns and one remove deletes both.
6. **Save wiring untested.** No DOM test library exists (`jest.config.ts` web-lib runs Node), so the card's branch logic must live in a pure function to be tested.
7. **Refused saves.** Realistic failures are 401, 429 and 5xx. `RateLimitInterceptor` already toasts every 429, so the card's own toast doubles it. A 400 body is `{ error: "<path>: <message>" }`.
8. **Skills merge.** Every writer stores strings (`saveableSkills` in the CV upload, Zod elsewhere), so a non-string needs a manual edit. Separately, at 100 profile skills `mergeSkills` drops new ones silently and the tool still answers `saved: true`.
9. **Remote is never unknown.** `packages/triggers/src/map-job.ts:23` stores `dto.isRemote ?? false` (inherited from upstream), so a posting that does not state its work mode is stored as on-site. `scoreRemote`'s "doesn't state a work mode, scored neutral" branch never runs, and a remote-only user's evaluation gives such a job 2 of 5.
10. **The title signal is the weak part, not the headline.** "Any shared word" gives the full 35 points to a third of all jobs for a two-word role like "Platform Engineer" (every "engineer"), and a headline sentence never matches all its words. Requiring all words of one role keeps the signal meaningful (722, or 2.8%).

## Global Constraints

- pnpm only. Tests: `pnpm test --selectProjects <project> --testPathPatterns <pattern>`; flags straight after `pnpm test`.
- Every writer of `users.preferences` reads the row with `.for("update")` in the transaction that writes it (`.claude/rules/database.md`).
- A preference the `savePreferences` tool takes has the same name, type and enum values in `userPreferencesSchema` (`save-preferences-shape.test.ts`).
- Free-text preferences are HTML-stripped in `userPreferencesSchema` (`.transform(stripHtml)` on each string).
- Dimension keys never change: `north_star`, `cv_match`, `level`, `comp`, `growth`, `remote`, `reputation`, `tech`, `speed`, `culture`. They are stored in `evaluations.dimensions`, `weights_used` and `preferences.evaluationWeights`.
- Default weights never change: 25, 15, 15, 10, 10, 5, 5, 5, 5, 5 in key order.
- Task 1 leaves the evaluation prompt's seven dimension lines byte-identical (a refactor must not move scores). Task 6 then changes exactly one, `north_star`, on purpose.
- A user with no `targetRoles` keeps today's evaluation fingerprint.
- `@ever-hust/ai` is not in `transpilePackages` and is server-only; anything a client component imports lives in `@ever-hust/utils`.
- `targetRoles`: at most 10 items of 200 chars.
- The owner allowed one commit per task on `develop`; each push and tag needs the owner's own yes.

## Review Focus

1. **Prompt drift from the registry refactor.** The seven "- key: definition" lines and their order in the evaluation prompt are unchanged. Test in Task 1.
2. **Fingerprint for users without `targetRoles`.** Adding the key must not mark every score stale. Test in Task 6 (pinned hash).
3. **Stored weights with an unknown key** (saved before Task 2). They load in the card without the key, scoring ignores them, and saving other preferences still works because the PATCH validates only what it receives. Test in Task 2.
4. **A refused save whose body is not JSON** (a proxy's HTML 502). The card shows the generic message and does not throw a second error. Test in Task 4.
5. **Target roles that are only level words or stop words** ("Senior", "The"), or that collapse to one word when stripped ("Staff Engineer"). Best for me gives no title points to the first and keeps the second whole, rather than matching a third of all jobs. Test in Task 6.

---

### Task 1: One registry of evaluation dimensions with plain names

**Files:**
- Create: `packages/utils/src/evaluation-dimensions.ts`; export from `packages/utils/src/index.ts`
- Modify: `packages/ai/src/evaluation/scoring.ts` (`DEFAULT_DIMENSIONS` derived from the registry; same export name and shape)
- Modify: `packages/ai/src/tools/evaluate-job.ts:210-217` (dimension lines built from the registry's `prompt`)
- Modify: `packages/ai/src/tools/learn-preference.ts` (description lists keys from the registry)
- Modify: `apps/web/components/canvas/evaluation-card.tsx` (delete `DIMENSION_LABELS`; label and `title` from the registry)
- Modify: `apps/web/components/profile/evaluation-priorities-card.tsx` (import the registry; show each description; drop the `dimensions` prop)
- Modify: `apps/web/app/(dashboard)/profile/page.tsx`, `apps/web/app/api/user/profile/route.ts` (delete `evaluationDimensions`), `packages/ai/src/index.ts` (delete the `DEFAULT_DIMENSIONS` re-export), `tests/e2e/authed/profile.authed.spec.ts` (delete the dimensions case)
- Modify: `.claude/rules/web-ui.md` (the `EvaluationPrioritiesCard` line), `.claude/rules/ai-chat.md` (one line: names and definitions come from the registry)
- Test: new `packages/utils/src/evaluation-dimensions.test.ts`, `packages/ai/src/tools/evaluate-job-skills.test.ts` (prompt lines), `apps/web/lib/__tests__/evaluation-priorities-card.test.ts`

**Interfaces:**
- Produces: `EVALUATION_DIMENSIONS: readonly { key: DimensionKey; label: string; description: string; prompt: string; weight: number; source: "llm" | "deterministic" }[]`, `DIMENSION_KEYS: readonly DimensionKey[]`, `type DimensionKey`, `dimensionLabel(key: string): string` (registry label, else the key title-cased, as the card does today).
- Labels and descriptions (owner may reword; see Open questions):

| key | label | description | source |
| --- | --- | --- | --- |
| north_star | Fit with your target roles | How closely the job matches the roles you're aiming for. Uses your headline until you add target roles. | AI |
| cv_match | Skills and experience | How well your CV and skills meet what the posting asks for. | AI |
| level | Seniority | The job's level against yours. Neutral when the posting doesn't say, as about 3 in 10 don't. | Rules |
| comp | Pay | The posted pay against your salary target. Neutral when no pay is posted, as in more than half of postings. | Rules |
| growth | Growth | The AI's read of the room to grow toward your next level. | AI |
| remote | Remote or on-site | Whether the job is remote, against your preference. It doesn't check the city. | Rules |
| reputation | Employer reputation | The AI's read of the employer's standing and any red flags. | AI |
| tech | Tech stack | How modern and relevant the tools are to you. | AI |
| speed | Hiring speed | The AI's rough estimate of how quickly the process reaches an offer. | AI |
| culture | Work culture | Signs of a hands-on, builder culture versus bureaucracy. | AI |

- Why these words (research above): "Work location" would promise a city check the remote scorer does not make; "Pay" and "Seniority" say when they fall back to neutral, because most postings lack pay and 3 in 10 lack a level; the five AI-judged factors say they are the AI's read, since 38% of postings have little description to read. The Profile card and the evaluation card show each factor's source ("AI" or "Rules") from the registry's `source`.
- `prompt` holds today's model-facing definition verbatim (for example `"alignment to the candidate's stated target role/archetype."`), present only on the seven `llm` entries; Task 6 rewords `north_star`'s.

- [x] **Step 1: Failing tests.** `evaluation-dimensions.test.ts`: the keys in order equal the Global Constraints list; weights equal 25, 15, 15, 10, 10, 5, 5, 5, 5, 5 and sum to 100; every `llm` entry has a `prompt`; `dimensionLabel("speed") === "Hiring speed"`, `dimensionLabel("remote") === "Remote or on-site"`, `dimensionLabel("new_key") === "New Key"`. `evaluate-job-skills.test.ts`: add `"keeps the dimension definitions word for word"`, asserting the prompt contains the seven current lines from `evaluate-job.ts:211-217` copied as literals. `evaluation-priorities-card.test.ts`: render with no `dimensions` prop; expect "Hiring speed", its description, and the source tags "AI" and "Rules".
- [x] **Step 2: Run** `pnpm test --selectProjects utils --selectProjects ai --selectProjects web-lib --testPathPatterns "evaluation-dimensions|evaluate-job-skills|evaluation-priorities"`. Expected: the new cases fail (module missing, old labels).
- [x] **Step 3: Implement.** Build the registry; derive `DEFAULT_DIMENSIONS` as `EVALUATION_DIMENSIONS.map(({ key, label, weight, source }) => ({ key, label, weight, source }))`; generate the prompt lines from `prompt`; delete the three removed copies and the route field.
- [x] **Step 4: Run** the Step 2 command, then `pnpm check-types` and `pnpm lint`. Expected: PASS. Open `/profile` and an evaluation card on a dev server and confirm the new names render.
- [x] **Step 5: Commit** `refactor(evaluation): one registry of scoring factors with plain names`.

### Task 2: Accept only the ten factor names

**Files:**
- Modify: `apps/web/lib/api-schemas.ts` (`evaluationWeights: z.partialRecord(z.enum(DIMENSION_KEYS), z.number().min(0).max(100))`, keeping the at-least-one-above-0 refine. Not `z.record(z.enum(...))`: in Zod 4 that requires every key, so it would refuse every partial map the chat stores; checked on zod 4.6: `z.record` with enum keys fails `{ comp: 1 }`, `z.partialRecord` passes it and fails `{ constructor: 1 }`)
- Modify: `packages/ai/src/evaluation/scoring.ts` (`resolveWeights`: `Object.hasOwn(DEFAULT_WEIGHTS, key)`)
- Test: `apps/web/lib/__tests__/api-schemas.test.ts`, `packages/ai/src/evaluation/scoring.test.ts`, `apps/web/lib/__tests__/evaluation-priorities.test.ts`

**Interfaces:**
- Consumes: `DIMENSION_KEYS` from Task 1.

- [x] **Step 1: Failing tests.** `api-schemas.test.ts`: `evaluationWeights: { constructor: 50 }` and `{ unknown: 5 }` fail; `{ comp: 50 }` and `{ comp: 12.5 }` pass (a partial map, as the chat stores). `scoring.test.ts`: `resolveWeights({ user: JSON.parse('{"constructor": 100, "comp": 10}') })` returns exactly the ten keys, and they sum to 100. `evaluation-priorities.test.ts`: `toWeightsDraft` drops `constructor` from a stored map (Review Focus 3).
- [x] **Step 2: Run** `pnpm test --selectProjects ai --selectProjects web-lib --testPathPatterns "api-schemas|scoring.test|evaluation-priorities"`. Expected: the schema and `resolveWeights` cases fail; the `toWeightsDraft` case already passes (a guard).
- [x] **Step 3: Implement** the `z.partialRecord` keys and the `Object.hasOwn` check.
- [x] **Step 4: Run** the Step 2 command. Expected: PASS.
- [x] **Step 5: Commit** `fix(evaluation): accept only the ten scoring factors as weight keys`.

### Task 3: Run each startup step on its own

**Files:**
- Modify: `apps/web/instrumentation.ts` (one `try` per step)
- Test: new `apps/web/lib/__tests__/instrumentation.test.ts`

- [x] **Step 1: Failing test.** Mock `@ever-hust/db/ensure-columns` with `ensureJobsColumns` rejecting and `ensureUserPreferenceKeys` resolving; set `DATABASE_URL`; `await register()`; expect `ensureUserPreferenceKeys` called with the URL and `register` not to throw. Mock `../startup-checks` (the test sits in `apps/web/lib/__tests__/`; `register` imports `./lib/startup-checks`, the same module) and leave the Langfuse keys unset, so `register` returns before tracing.
- [x] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns instrumentation`. Expected: FAIL (the second step is skipped).
- [x] **Step 3: Implement** a separate `try`/`catch` per step, each warning with its own name.
- [x] **Step 4: Run** the Step 2 command. Expected: PASS.
- [x] **Step 5: Commit** `fix(startup): run the skills move even when the jobs columns check fails`.

### Task 4: Editor robustness: duplicates, testable Save, clear errors

**Files:**
- Modify: `apps/web/lib/job-preferences.ts` (`toDraft` dedupes each list, case-insensitively, first spelling kept; `choiceOptions` dedupes extras; new `planSave`). A stored duplicate stays stored until the user saves that field, because `buildPreferencesPatch` compares deduped drafts.
- Create: `apps/web/lib/save-error.ts`
- Modify: `apps/web/components/profile/job-preferences-card.tsx`, `apps/web/components/profile/evaluation-priorities-card.tsx` (act on `planSave`; read refused saves through `saveErrorMessage`; no toast when it returns null)
- Modify: `.claude/rules/web-ui.md` (the `JobPreferencesCard` line)
- Test: `apps/web/lib/__tests__/job-preferences.test.ts`, `job-preferences-card.test.ts`, `evaluation-priorities-card.test.ts`

**Interfaces:**
- Produces: `planSave(saved: UserPreferences, draft: Draft, pending: Partial<Record<ListKey, string>>): { kind: "invalid"; draft: Draft; message: string } | { kind: "unchanged"; draft: Draft } | { kind: "save"; draft: Draft; patch: Record<string, unknown> }`. `draft` is the committed draft in every case.
- Produces: `saveErrorMessage(status: number, body: unknown): string | null`. 400 → `body.error` when it is a non-empty string, else the generic message; 401 → `"Your session has ended. Sign in again to save."`; 429 → `null` (the global interceptor already toasts); anything else → `"Couldn't save. Please try again."`.
- Produces: `apps/web/lib/save-error.ts` with `saveErrorMessage` (moved there, not in `job-preferences.ts`, since both cards use it) and `class SaveError extends Error { constructor(readonly userMessage: string | null) }`. Each card's `mutationFn` throws a `SaveError` built from `saveErrorMessage`, reading the body with `res.json().catch(() => null)`.

- [x] **Step 1: Failing tests.** `job-preferences.test.ts`: `toDraft({ dealBreakers: ["No travel", "no travel"] }).dealBreakers` equals `["No travel"]`; `choiceOptions(JOB_TYPE_CHOICES, ["x", "x"])` lists `x` once; `planSave` returns `invalid` for min above max (with the committed pending text in `draft`), `unchanged` for an untouched draft, and `save` with the patch for a changed one; new `save-error.test.ts`: `saveErrorMessage` covers 400 with and without `error`, 401, 429, 500, and a `null` body (Review Focus 4). Both card tests: `mutationFn` against `fetch` answering 401 rejects with `userMessage` equal to the 401 text, and against 429 rejects with `userMessage` null.
- [x] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns "job-preferences|evaluation-priorities"`. Expected: the new cases fail.
- [x] **Step 3: Implement.** Move the card's save branching into `planSave`; the card switches on `kind`. Both cards' `onError` toast `error.userMessage` when it is a string and stay quiet when it is null.
- [x] **Step 4: Run** the Step 2 command, then `pnpm --filter web check-types` and `pnpm --filter web lint`. Expected: PASS.
- [x] **Step 5: Commit** `fix(profile): dedupe preference lists, test the Save decision, and explain refused saves`.

### Task 5: Skills merge takes clean data and reports what did not fit

**Files:**
- Modify: `packages/ai/src/tools/candidate-skills.ts` (export `cleanSkills`)
- Modify: `packages/ai/src/tools/save-preferences.ts` (`mergeSkills` reads existing skills through `cleanSkills`; the result carries `profileSkillsNotAdded` when the cap drops any; the tool description tells the model to say so)
- Modify: `.claude/rules/database.md` (the `profileSkills` line)
- Test: `packages/ai/src/tools/save-preferences.test.ts`

**Interfaces:**
- Produces: a `savePreferences` result field `profileSkillsNotAdded?: string[]`, present only when non-empty.

- [x] **Step 1: Failing tests.** `"skips a stored skill that is not text"`: `fakeUsers.row.skills = [42, "React", null]`, `profileSkills: ["Go"]` → stored `["React", "Go"]`, `saved: true`. `"reports skills the profile limit left out"`: 100 stored, `profileSkills: ["A", "B"]` → `profileSkillsNotAdded: ["A", "B"]`, stored list unchanged.
- [x] **Step 2: Run** `pnpm test --selectProjects ai --testPathPatterns save-preferences`. Expected: both fail (`raw.replace` throws on 42; no field).
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** the Step 2 command. Expected: PASS.
- [x] **Step 5: Commit** `fix(chat): keep the skills merge to text and report skills over the profile limit`.

### Task 6: Target roles preference

**Files:**
- Modify: `apps/web/lib/api-schemas.ts` (`targetRoles: z.array(z.string().max(200).transform(stripHtml)).max(10).optional()`; add to `CLEARABLE_PREFERENCE_KEYS`)
- Modify: `packages/ai/src/tools/save-preferences.ts` (same field, described "Job titles the user is aiming for, e.g. 'Staff Platform Engineer'")
- Modify: `packages/ai/src/tools/evaluate-job.ts` (candidate line `Target roles: …` or `—`; the registry's `north_star` prompt becomes `"alignment to the candidate's target roles (or, with none, their headline)."`)
- Modify: `packages/ai/src/evaluation/fingerprint.ts` (`targetRoles` enters the hashed object only when set)
- Modify: `apps/web/lib/match-profile.ts` and `apps/web/lib/best-for-me.ts` (the title signal: with target roles, 35 points when the job title holds **every** word of **any one** role. Level words are stripped from a role only when at least two words remain ("Senior Platform Engineer" → "Platform Engineer"), else the role is kept whole: stripping "Staff Engineer" to "engineer" matched 8,791 of 25,615 recent jobs against 339 kept whole, and "Head of Product" 1,722 against 15. A role made only of level words ("Senior") is skipped; without target roles, today's headline rule, any shared word, unchanged. Target roles replace the headline; they are never ORed with it)
- Modify: `apps/web/lib/job-preferences.ts`, `apps/web/components/profile/job-preferences-card.tsx` (`targetRoles` in `Draft`, `LIST_LIMITS` `{ max: 10, length: 200 }`, a "Target roles" list first in the form and the view)
- Modify: `packages/ai/src/prompts.ts` (onboarding bullet: "The job titles they're aiming for (save in preferences.targetRoles)")
- Modify: `.claude/rules/web-ui.md` (the Best for me line: title words come from target roles, else the headline), `.claude/rules/ai-chat.md`, `docs/upstream-review/deviations.md` (extend the skills-split row: `targetRoles` and the north_star wording)
- Test: `api-schemas.test.ts`, `save-preferences-shape.test.ts`, `tool-schemas.test.ts`, `evaluate-job-skills.test.ts`, `fingerprint.test.ts`, `match-profile.test.ts`, `job-preferences.test.ts`, `job-preferences-card.test.ts`, `prompts.test.ts`, `tests/e2e/authed/profile.authed.spec.ts`

**Interfaces:**
- Consumes: Task 1's registry (`north_star.prompt`), Task 4's `planSave` and `Draft`.
- Produces: `MatchProfile.title: { kind: "roles"; roles: string[] } | { kind: "headline"; text: string } | null`, each role already reduced by the two-word stripping rule replacing `titleText` (one shape, so the SQL picks the rule by `kind` instead of a second flag). `isEmptyProfile` treats `title === null` as no title.
- SQL shape for roles: each role through `plainto_tsquery('english', role)` (count the two remaining words in SQL with `numnode(...) >= 3`, which is two lexemes, when JS cannot know stop words such as "of"; pass both the stripped and the whole form and pick per role), roles with `numnode = 0` dropped, the rest joined with the tsquery `||` operator; the array reaches SQL as one `sql.param(...)` (`.claude/rules/web-ui.md`).

- [x] **Step 1: Failing tests.**
  - `fingerprint.test.ts`: the two pinned hashes stay as they are (Review Focus 2); `{ targetRoles: ["Staff Engineer"] }` changes the hash.
  - `evaluate-job-skills.test.ts`: prompt contains `Target roles: Staff Platform Engineer, Principal Engineer` and, with none, `Target roles: —`.
  - `match-profile.test.ts`: `title` is `{ kind: "roles", roles: ["Platform Engineer"] }` for `targetRoles: ["Senior Platform Engineer"]` with headline "Data Analyst"; `{ kind: "headline", … }` when none are set; `targetRoles: ["Senior"]` with no headline gives `null` (Review Focus 5); `"Staff Engineer"` stays whole.
  - `best-for-me.integration.test.ts` (real Postgres): with `targetRoles: ["Platform Engineer"]`, "Senior Platform Engineer" gets title points and "Software Engineer" does not; with `["Staff Engineer"]`, "Staff Engineer" gets them and "Software Engineer" does not; with `["Head of Product"]`, "Head of Product" gets them and "Product Designer" does not; with two roles, a title matching either gets them; with none, today's headline behaviour holds.
  - `api-schemas.test.ts`: 10 accepted, 11 refused, HTML stripped, `null` clears.
  - `save-preferences-shape.test.ts` and `tool-schemas.test.ts`: the tool takes `targetRoles`.
  - `job-preferences.test.ts`: `toDraft` and `buildPreferencesPatch` carry `targetRoles`.
  - `job-preferences-card.test.ts`: the view shows "Target roles".
  - `prompts.test.ts`: the onboarding text mentions `targetRoles`.
  - E2E: add a target role on Profile and see it after a reload, then remove it.
- [x] **Step 2: Run** `pnpm test --selectProjects ai --selectProjects web-lib --testPathPatterns "fingerprint|evaluate-job-skills|match-profile|api-schemas|save-preferences|tool-schemas|job-preferences|prompts.test"`. Expected: the new cases fail; the pinned-hash cases pass (guards).
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** the Step 2 command, `pnpm check-types`, `pnpm lint`, then the Profile e2e spec against a dev server on a throwaway Postgres (setup in `.remember/remember.md` Context). Expected: PASS.
- [x] **Step 5: Commit** `feat(preferences): target roles for scoring and Best for me`.

### Task 7: Whole-branch check

- [x] `pnpm check-types`, `pnpm lint`, `pnpm test` with `NEXT_PUBLIC_HUST_PAYMENTS_ENABLED` unset and `true`, and the opt-in Postgres integration tests.
- [x] Full Playwright suite on a dev server and a throwaway Postgres.
- [x] Fresh whole-branch review on the most capable model, with this plan's Review Focus; fix Critical and Important findings test-first.
- [x] Release note: new factor names; the target roles field; if prod serves the orchestrator prompt from Langfuse, republish it with the onboarding bullet from Task 6 and the earlier skills bullet.

## Later (not in this plan)

- **Work mode as its own plan, not a one-line change.** Research (2026-12-07, read-only prod): of 25,615 jobs posted in 30 days, 9,113 are `is_remote = true` and 16,502 `false`. Of the `false` ones, 8,033 have little or no description (mode really unknown), 1,325 mention "hybrid", 216 have a description that clearly says remote and 64 say remote in the title or location. Changing `map-job.ts:23` from `?? false` to `?? null` alone would change almost nothing: Trommel's plugins already collapse unknown to `false` themselves (806 set it from a "remote" token in the location, 137 hard-code `false`, 78 use `?? false`). The fix is a `work_mode` enum (`remote`, `hybrid`, `onsite`, or null for not stated) derived at ingest from Trommel's flag plus the title, location and description, read by the filters, the job card, `scoreRemote`, Best for me's remote points, `searchJobs` and job alerts (about 25 files read `isRemote`). Until then, a remote-only user's scores treat about 36% of recent postings as on-site. Inherited from upstream.
- Partial title credit for the headline fallback (the deferred Best for me minor: one shared word earns all 35 points), for example the fraction of words matched.

- Delete `ensureUserPreferenceKeys` and its boot call one release after the preferences editor ships. Production had nothing to move on 2026-12-07; the step only covers the rollout window.
- Match skills against job titles (the indexed `to_tsvector('english', title)`), so the skills signal reaches more than the 13% of postings with a skills list. The owner left this out on 2026-12-07.

## Open questions

- Plain factor names in Task 1: **decided 2026-12-07**, the revised table with its descriptions and AI/Rules tags.
- Best for me title signal: **decided 2026-12-07**. Target roles replace the headline, and a role scores only when all its words are in the title (722 of 25,615 recent jobs for "Platform Engineer" versus 8,958 with today's any-word rule, and 10,163 for headline OR role).
- Work mode: **decided 2026-12-07**, its own plan, written after this one is built (see Later).
- Target roles limit: **decided 2026-12-07**, 10 titles of 200 characters.
- Execution: **built 2026-12-07** natively with one whole-branch review (no Critical or Important findings; three Minor fixed in `6a52031`, HTML-stripping chat-saved lists left as it is for every chat list).
