# Manual Job Preferences Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Built on `develop` (00e0e5b..d490e5d, 2026-12-07), native execution with one whole-branch review (Fable 5.2) and its fix pass. Not released: it ships in the next Assay tag, then this plan moves to `plans/completed/`.

**Goal:** Let a user edit every job-search preference, their deal-breakers and their scoring priorities by hand on the Profile page, alongside the chat, and give skills one meaning per list: skills they have, and skills they want to use.

**Architecture:** The Profile page's read-only "Job Preferences" card becomes an inline editor, plus a new "What matters most" card for evaluation weights. Both save through the existing `PATCH /api/user/settings`, which learns to clear a field when sent `null`. The chat's single `skills` preference splits in two: skills the user has go to `users.skills` (the one list every claim reads), and skills they want to use go to a new `preferences.targetSkills`, which ranking and the evaluation read as interest, never as a claim. A startup step moves each stored `preferences.skills` into `targetSkills`.

**Tech Stack:** Next.js 16 App Router, React 19, TanStack Query, Zod, Drizzle on Postgres, Jest (static-markup component tests), Playwright.

**Spec:** None separate. The owner's decisions on 2026-12-07 (in the chat that wrote this plan) are the spec:
1. Edit on the Profile page card (not Settings).
2. The editor includes the evaluation weights the chat's `learnPreference` sets.
3. Split skills: Profile list = skills the user has, the only source for claims; new "want to use" list for ranking, search and the evaluation's interest line; existing chat-saved `preferences.skills` move to "want to use"; the evaluation prompt reads the Profile list.

Findings that motivated item 3 (verified in code on 2026-12-07; upstream `9e671e8` has the same lines):
- `preferences.skills` (written only by the chat's `savePreferences`, described as skills the user "has or wants to use") is read only by the evaluation prompt (`packages/ai/src/tools/evaluate-job.ts:165`) and the fingerprint.
- `users.skills` (Profile editor, CV upload) is read by Best for me ranking, `cvSkillOverlap`, `getUserProfile` and every drafting tool, but not by the evaluation prompt.

## Global Constraints

- pnpm only. Run tests with `pnpm test --selectProjects <project> --testPathPatterns <pattern>`.
- Every writer of `users.preferences` reads the row with `.for("update")` in the transaction that writes it back (`.claude/rules/database.md`).
- A preference field the `savePreferences` tool takes has the same name, type and enum values in `userPreferencesSchema` (`apps/web/lib/api-schemas.ts`). Test: `save-preferences-shape.test.ts`.
- User-entered text is HTML-stripped server-side (`stripHtml` / the profile PATCH transform).
- Fixed choices, copied from the existing schemas: `jobTypes` fulltime, parttime, contract, internship; `roleLevel` junior, mid, senior, lead, manager, executive; `remotePreference` remote, hybrid, onsite, any; `companySizes` startup, small, medium, large, enterprise; `timeline` immediately, 1-2-weeks, 1-month, just-exploring.
- Limits: `targetSkills` at most `MAX_PROFILE_SKILLS` (100) items of 100 chars; `dealBreakers` 10 × 200; `locations` and `industries` 20 × 200; salary integers 0–10,000,000; each weight a number 0–100 (not only integers: `learnPreference` accepts any number in range and stores it), at least one above 0.
- Weight keys are `DEFAULT_DIMENSIONS` keys (`packages/ai/src/evaluation/scoring.ts:24`). A stored `evaluationWeights` may be partial: `learnPreference` stores only the keys the user named, merged over earlier ones (`reconcileWeights(current, valid)`). `resolveWeights` fills the rest from the defaults and renormalizes to 100, so the UI shows each weight's share of the total. `runEvaluateJob` passes no org layer (`resolveWeights({ user, override })`), so defaults plus the user's map are the effective weights.
- `packages/ui` has no Select, Switch, Checkbox or Slider: use native `<select>`, `<input type="checkbox">` and `<input type="number">` with labels, as `BestForMeCard` does.
- The owner allowed one commit per task on `develop` (2026-12-07). Each push and each tag still needs the owner's own yes.

## Review Focus

1. **Stored values outside the fixed choices** (the chat stored free text such as `"full-time"` or a text `roleLevel`). The editor shows them as selected extra options the user can remove, and saving without touching them keeps them. Test in Task 3.
2. **Clearing a field.** Removing every deal-breaker, emptying salary min, or "Reset to defaults" on weights deletes the key, so the evaluation reads "not set" rather than `[]` or 0 where those differ. Tests in Tasks 1 and 4.
3. **Fingerprint stability.** Moving `preferences.skills` to `targetSkills` must not mark every scored job "Scored before your profile changed". Test in Task 2.
4. **A wanted skill never becomes a claim.** `targetSkills` must not reach `candidateSkills`/`allCandidateSkills` callers, `cvSkillOverlap` or `getUserProfile`'s skills list. Test in Task 2.
5. **Salary min above max.** The editor refuses to save and says why. The server accepts it as today (the chat can already store it). Test in Task 3.

Accepted risk, not tested: during a rolling deploy an old pod's `savePreferences` can still write `preferences.skills` after the new pod's boot step ran. The new code ignores that key until the next boot moves it. The window is one rollout.

---

### Task 1: Settings save can clear preferences, and the schema learns `targetSkills` and `evaluationWeights`

**Files:**
- Modify: `apps/web/lib/api-schemas.ts` (`userPreferencesSchema`, `settingsPatchSchema`)
- Modify: `apps/web/app/api/user/settings/route.ts`
- Test: `apps/web/lib/__tests__/user-settings-route.test.ts`, `apps/web/lib/__tests__/api-schemas.test.ts`

**Interfaces:**
- Produces: `userPreferencesSchema` without `skills`, with `targetSkills: z.array(z.string().max(100)).max(MAX_PROFILE_SKILLS).optional()` and `evaluationWeights: z.record(z.string().max(30), z.number().min(0).max(100)).refine(w => Object.values(w).some(v => v > 0)).optional()` (no `.int()`: a chat-learned 12.5 must round-trip through the editor).
- Produces: `CLEARABLE_PREFERENCE_KEYS = ["jobTypes","salaryMin","salaryMax","salaryCurrency","industries","roleLevel","locations","remotePreference","targetSkills","companySizes","timeline","dealBreakers","evaluationWeights"] as const` exported from `api-schemas.ts`. In `settingsPatchSchema.preferences` each of these also accepts `null`.

- [ ] **Step 1: Failing tests.** In `user-settings-route.test.ts`: `"a null preference deletes the key"` (existing `{ dealBreakers: ["x"], salaryMin: 1 }`, PATCH `{ preferences: { dealBreakers: null } }` → stored preferences equal `{ salaryMin: 1 }`, no `dealBreakers` key); `"null is refused for a key that is not clearable"` (`{ preferences: { aiModel: null } }` → 400). In `api-schemas.test.ts`: `evaluationWeights` of all zeros fails, `{ comp: 30 }` and `{ comp: 12.5 }` pass, `{ comp: 101 }` fails; `targetSkills` is accepted and `skills` is stripped (not in the parsed output).
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns "user-settings-route|api-schemas"`. Expected: the new cases fail.
- [ ] **Step 3: Implement.** Build the patch schema from `userPreferencesSchema.partial()` by extending each clearable key with `.nullable()`. In the route, after the merge, `delete merged[key]` for every key whose incoming value is `null`. Leave the `apiKeys` handling as it is.
- [ ] **Step 4: Run** the same command. Expected: PASS. Then `pnpm --filter web check-types`.
- [ ] **Step 5: Commit** `feat(settings): clear a preference with null, and accept target skills and evaluation weights`.

### Task 2: Split skills: chat tool, evaluation prompt, fingerprint, ranking and the stored data

**Files:**
- Modify: `packages/ai/src/tools/save-preferences.ts`
- Modify: `packages/ai/src/tools/evaluate-job.ts` (`buildPrompt` input and the `Skills:` line)
- Modify: `packages/ai/src/evaluation/fingerprint.ts`
- Modify: `apps/web/lib/match-profile.ts`
- Modify: `packages/db/src/ensure-columns.ts`, `apps/web/instrumentation.ts`
- Modify: `.claude/rules/ai-chat.md` (the LLM context hygiene line), `.claude/rules/database.md`, `docs/upstream-review/deviations.md` (new row: upstream keeps one `preferences.skills` read only by the evaluation prompt; ours splits have/want; verdict ADAPT by hand for any upstream change touching skills in `save-preferences.ts`, `evaluate-job.ts` or `fingerprint.ts`)
- Modify: `tests/e2e/auth.setup.ts:39` (the seeded user stores `preferences.skills`; seed it as `targetSkills`, since the seed runs after the server's boot step and would otherwise leave a key no code reads)
- Test: `packages/ai/src/tools/save-preferences.test.ts`, `packages/ai/src/tools/__tests__/tool-schemas.test.ts` (the `savePreferencesTool schema` block: the full-input case at about line 977 and "should reject skills array exceeding 100 items" at about line 1079 use `preferences.skills`, which the object schema would now strip, so the reject case would wrongly pass; move both to `targetSkills` and add a `profileSkills` over-limit case), `packages/ai/src/tools/evaluate-job.test.ts`, `packages/ai/src/evaluation/fingerprint.test.ts`, `apps/web/lib/__tests__/match-profile.test.ts`, `apps/web/lib/__tests__/save-preferences-shape.test.ts`, new `apps/web/lib/__tests__/user-preference-keys.integration.test.ts` (real Postgres, opt-in on the same `USER_PREFS_IT_DATABASE_URL` as the lock test, so CI's E2E job runs it with no workflow change), `apps/web/lib/__tests__/user-preferences-lock.integration.test.ts` (WRITERS list)

**Interfaces:**
- Consumes: `userPreferencesSchema.targetSkills` from Task 1.
- Produces: `savePreferences` input `preferences.targetSkills` (replaces `preferences.skills`, description "Skills the user wants to use in their next role. Not skills they claim to have.") and top-level `profileSkills?: string[]` (max `MAX_PROFILE_SKILLS`, each ≤ `MAX_PROFILE_SKILL_LENGTH`, description "Skills the user says they have; added to their profile skills"). `profileSkills` merge into `users.skills` in the same `.for("update")` transaction: existing first, HTML stripped, case-insensitive dedupe, capped at `MAX_PROFILE_SKILLS`.
- Produces: `ensureUserPreferenceKeys(databaseUrl: string): Promise<void>` in `ensure-columns.ts`, same 5 s timeout pattern as `ensureJobsColumns`, called from `instrumentation.ts` after it.

- [ ] **Step 1: Failing tests.**
  - `save-preferences.test.ts`: `"profileSkills merge into users.skills without duplicates"` (existing `["React"]`, input `["react","Go"]` → `["React","Go"]`); `"targetSkills save to preferences and skills is not a preference"`.
  - `evaluate-job.test.ts`: `buildPrompt`'s `Skills:` line lists `users.skills` ∪ CV skills and none of `targetSkills`; a separate line `Skills they want to use (interest, not experience): …` lists `targetSkills`, or `—`.
  - `fingerprint.test.ts`: `"moving preferences.skills to targetSkills keeps the fingerprint"` (`{ skills: ["Go"] }` and `{ targetSkills: ["Go"] }` hash the same); a user with neither keeps today's hash (pin the current hex for a fixed input before changing the code).
  - `match-profile.test.ts`: `targetSkills` add to `skills` in the match profile (ranking interest), after `users.skills` and CV skills.
  - `user-preference-keys.integration.test.ts` (real Postgres): `ensureUserPreferenceKeys` moves `{ skills: ["Go"] }` to `{ targetSkills: ["Go"] }`; appends to an existing `targetSkills`; drops a non-array `skills`; leaves a row with neither key and a row with null preferences unchanged; a second run changes nothing (compare `updated_at` and the JSON).
- [ ] **Step 2: Run** `pnpm test --selectProjects ai --testPathPatterns "save-preferences|evaluate-job.test|fingerprint"` and `pnpm test --selectProjects web-lib --testPathPatterns "match-profile|save-preferences-shape"`. Expected: the new cases fail.
- [ ] **Step 3: Implement.**
  - Fingerprint: replace `"skills"` with `"targetSkills"` in `EVALUATION_PREFERENCE_KEYS`, but keep the canonical slot name `skills` for it (one comment: the data moved, so a moved value must not mark scores stale).
  - Evaluation prompt: pass `userSkills` (`asStringArray(user.skills)`) into `buildPrompt`, `Skills:` = `allCandidateSkills(userSkills, cv.skills)`.
  - Data move: `UPDATE users SET preferences = (preferences - 'skills') || jsonb_build_object('targetSkills', COALESCE(preferences->'targetSkills','[]'::jsonb) || COALESCE(preferences->'skills','[]'::jsonb)) WHERE preferences ? 'skills' AND jsonb_typeof(preferences->'skills') = 'array'`. A non-array `skills` is dropped by a second statement.
  - Update the two rule files and the deviations row.
- [ ] **Step 4: Run** the Step 2 commands, then both opt-in integration tests on a throwaway Postgres (`USER_PREFS_IT_DATABASE_URL=… pnpm test --selectProjects web-lib --runInBand --testPathPatterns "user-preference-keys|user-preferences-lock"`, setup in `database.md`), then `pnpm check-types` and `pnpm lint`. Expected: PASS, none skipped.
- [ ] **Step 5: Commit** `feat(skills): split skills the user has from skills they want to use`.

### Task 3: Editable Job Preferences card on Profile

**Files:**
- Create: `apps/web/components/profile/job-preferences-card.tsx`
- Modify: `apps/web/app/(dashboard)/profile/page.tsx` (replace lines 254–332 with the card, always shown; relabel the Skills card "Skills I have")
- Modify: `apps/web/components/onboarding/onboarding-wizard.tsx:132` (the failure toast says "update them in Settings"; preferences are now edited on the Profile page)
- Modify: `.claude/rules/web-ui.md` (one line under "Where things live")
- Test: new `apps/web/lib/__tests__/job-preferences-card.test.ts`, `tests/e2e/authed/profile.authed.spec.ts`

**Interfaces:**
- Consumes: Task 1's clearable PATCH and `UserPreferences` type.
- Produces: `JobPreferencesCard({ initial }: { initial: UserPreferences })`, a view mode (today's layout plus "Skills I want to use", "Industries" and an empty-state line) and an Edit mode. Save sends only changed keys; an emptied list or number is sent as `null`. Uses `useMutation` and toasts like `BestForMeCard` (the root layout mounts `QueryProvider`). The Profile page loads with plain `fetch` + `useState`, not React Query, so on success the card keeps the saved values as its own state and returns to view mode. It does not call the page's `reloadProfile`, which would blank the whole page to its skeleton.

- [ ] **Step 1: Failing tests** (static markup, mocks as in `best-for-me-card.test.ts`): `"shows an empty state with an Edit button when nothing is saved"`; `"a stored value outside the choices shows as a checked option"` (`jobTypes: ["full-time"]` → a checked checkbox labelled `full-time`); `"save sends only changed keys and null for a cleared list"` (remove the last deal-breaker → body `{ preferences: { dealBreakers: null } }`); `"refuses salary min above max"` (`mutationFn` not called, error text "Minimum salary is above maximum"). E2E: the existing text-`roleLevel` case still passes; add "edit a deal-breaker on Profile and see it after reload".
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns job-preferences-card`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the card. Checkbox groups for `jobTypes`, `roleLevel`, `companySizes`; `<select>` for `remotePreference` and `timeline` (with a "Not set" option meaning `null`); number inputs plus a currency text input (placeholder `USD`) for salary; add/remove chip lists for `locations`, `industries`, `targetSkills` and `dealBreakers`, enforcing the Global Constraints limits in the client.
- [ ] **Step 4: Run** the unit test, `pnpm --filter web check-types`, `pnpm lint`. Then check the live page in the browser on the local stack (`pnpm dev` on 8443 or the Docker stack): edit every field, save, reload, and confirm the values and a clean console. Close the tab after.
- [ ] **Step 5: Commit** `feat(profile): edit job preferences and deal-breakers on the Profile page`.

### Task 4: "What matters most" card for evaluation weights

**Files:**
- Create: `apps/web/components/profile/evaluation-priorities-card.tsx`
- Modify: `apps/web/app/api/user/profile/route.ts` (return `evaluationDimensions: DEFAULT_DIMENSIONS.map(({ key, label, weight }) => ({ key, label, weight }))`, imported from `@ever-hust/ai`)
- Modify: `packages/ai/src/index.ts` (add `export { DEFAULT_DIMENSIONS } from "./evaluation/scoring";`, as line 32 already re-exports the fingerprint helpers; no new `package.json` export)
- Modify: `apps/web/app/(dashboard)/profile/page.tsx` (render the card under Job Preferences)
- Test: new `apps/web/lib/__tests__/evaluation-priorities-card.test.ts`, `tests/e2e/authed/profile.authed.spec.ts` (GET profile has 10 `evaluationDimensions`)

**Interfaces:**
- Consumes: `evaluationWeights` and its null-clear from Task 1.
- Produces: `EvaluationPrioritiesCard({ dimensions, initial }: { dimensions: { key: string; label: string; weight: number }[]; initial?: Record<string, number> })`. Shows each dimension's weight (stored, else default) as a 0–100 number input and its share of the total as a percent. "Save" sends the full map. "Reset to defaults" sends `{ evaluationWeights: null }`. A line says the chat also adjusts these when you tell it what matters.

- [ ] **Step 1: Failing tests:** `"shows defaults and 25% for North Star when nothing is saved"`; `"shows stored weights and their shares"` (`{ comp: 50 }` merged with defaults → comp share `50 / 140` → `36%`); `"Reset sends null"`; `"refuses all zeros"`.
- [ ] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns evaluation-priorities-card`. Expected: FAIL.
- [ ] **Step 3: Implement** the card and the profile route field.
- [ ] **Step 4: Run** the unit test, check-types, lint, and the same live browser check as Task 3 for this card. Then evaluate one job in the chat and confirm the evaluation card's weights reflect the saved values.
- [ ] **Step 5: Commit** `feat(profile): edit evaluation priorities on the Profile page`.

### Task 5: Whole-branch check

- [ ] `pnpm check-types`, `pnpm lint`, `pnpm test` with payments off and on (as the Best for me work did), and the three opt-in Postgres integration tests.
- [ ] Search `tests/e2e/` for `/api/user/settings`, `/api/user/profile`, "Job Preferences" and `skills` and update any spec the changes break.
- [ ] Fresh whole-branch review on the most capable model; fix Critical and Important findings test-first.
- [ ] When released: if prod serves the orchestrator prompt from Langfuse, nothing in it needs a change (the tool descriptions carry the split). Note in the release message that `ensureUserPreferenceKeys` runs at the first boot.
