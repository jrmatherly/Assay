# Preferences shape: the chat tool writes what the web reads

Date: 2026-12-04. Status: built and released as `v0.2.2` on 2026-12-04. "As built" at the end says what was checked and what was not. Fork-only: upstream `ever-co/ever-hust` has the same fault at `9e671e8`.

## Goal

A preference saved through the chat is stored in the shape the web app reads, so it shows on the profile page and never breaks it.

## The fault

`users.preferences` is one JSON column with two writers that disagree on four fields.

| Field | `savePreferences` chat tool writes | Web schema reads and writes |
| --- | --- | --- |
| Job types | `jobType`, a list | `jobTypes`, a list |
| Role level | `roleLevel`, one text value | `roleLevel`, a list |
| Company size | `companySize`, one text value | `companySizes`, a list of `startup`, `small`, `medium`, `large`, `enterprise` |
| Timeline | `timeline`, free text up to 50 characters | `timeline`, one of `immediately`, `1-2-weeks`, `1-month`, `just-exploring` |

The tool is `packages/ai/src/tools/save-preferences.ts` (the input schema at lines 16 to 63). It spreads its input over the stored object with no validation. The web schema is `userPreferencesSchema` in `apps/web/lib/api-schemas.ts` (lines 203 to 224). `PATCH /api/user/settings` validates against it.

## What it causes

1. **The profile page breaks.** `apps/web/app/(dashboard)/profile/page.tsx` renders role level with `prefs.roleLevel.join(", ")` (lines 258 to 262). On a text value that throws `TypeError: prefs.roleLevel.join is not a function`. Measured by running the expression in node. The page has an error boundary (`apps/web/app/(dashboard)/profile/error.tsx`), so the user gets the error screen instead of the profile. Not seen in a browser.
2. **The chat is told to do it.** The system prompt's onboarding flow (`packages/ai/src/prompts.ts`, lines 90 to 106) tells the model to collect role level and save as it goes with `savePreferences`. A chat onboarding stores role level as text by design.
3. **Three fields are saved and shown nowhere.** Only the profile page reads `jobTypes`, `companySizes` and `timeline`. No scoring, alert or search code reads either spelling. A value saved by chat is stored, handed back to the model by `getUserProfile`, and never displayed.

## What is not affected

- Job scoring. `scoreLevel` (`packages/ai/src/evaluation/scoring.ts:289`) and the evaluation prompt accept role level as text or as a list, and `packages/ai/src/tools/evaluate-job-level.test.ts` (lines 63 to 69) covers both. Text is a known stored shape, not corruption.
- The other chat tools that write preferences. `learnPreference` writes `evaluationWeights` and `captureWritingStyle` writes `writingStyle`. Neither overlaps the web's fields.
- Data on the owner's deployment. The live profile holds web-shaped preferences, and the local database holds none (checked 2026-12-04). Nothing stored needs converting.

## Decisions (the owner, 2026-12-04 13:59 EST)

All three parts are wanted, in a later session.

1. **The tool writes the web's shape.** `jobTypes` as a list, `roleLevel` as a list, `companySizes` as a list of the five allowed values, `timeline` as one of the four allowed values. The field descriptions the model reads change to match.
2. **A test ties the two together.** A test under `apps/web/lib/__tests__/` builds a full `savePreferences` input and parses it through `userPreferencesSchema`, so a field that drifts on either side fails. `apps/web` already depends on `@ever-hust/ai`, so the test can import both.
3. **The profile page accepts a stored text role level.** It shows the value instead of throwing.

Left out on purpose:

- Converting stored `jobType`, `companySize` or text `roleLevel` values. None exist on this deployment.
- Moving `userPreferencesSchema` into a shared package so the tool can import it. That is a larger difference from upstream than the fault justifies.

## What the change touches

- `packages/ai/src/tools/save-preferences.ts`: the four fields.
- `packages/ai/src/prompts.ts`: the onboarding list names the timeline values in words ("1-2 weeks", "just exploring"). Check that the model can still map them to the four stored values. The tool's field description is the place to state them.
- `apps/web/app/(dashboard)/profile/page.tsx`: the role level render.
- Tests that pin the tool's current shape and change with it: `packages/ai/src/tools/__tests__/tool-schemas.test.ts` (lines 968 to 977 and 1101 to 1117) and `packages/ai/src/tools/save-preferences.test.ts`.
- `docs/upstream-review/deviations.md`: a new row, because upstream has the same tool. `.claude/rules/ai-chat.md` or `.claude/rules/database.md`: one sentence naming the test that guards the shape.

## Checks before calling it done

- The new test fails against the current tool and passes after the change.
- `TZ=UTC pnpm test`, `pnpm check-types`, `pnpm lint` and `pnpm build`.
- On the local stack: with `preferences.roleLevel` set to a text value, `/profile` renders. This needs the owner's sign-in, because email sign-in is off there.
- A chat that asks to save a role level, job type, company size and timeline stores all four under the web's names, and the profile page shows them.

## Until it ships

Asking the chat to save or change role level, job types, company size or timeline is the trigger. Preferences saved through the settings API are in the right shape.

## As built

- Released in `v0.2.2`. All three parts are in, plus one thing found in review: the tool's result no longer returns stored API keys to the model.
- The shape test is `apps/web/lib/__tests__/save-preferences-shape.test.ts`. It failed against the old tool and passes now. It compares field names, list-or-text types and enum values. It does not compare length or count limits.
- The unit suite, `check-types`, `lint` and `build` passed.
- A text role level rendering on `/profile` was checked by a new end-to-end test in CI (`tests/e2e/authed/profile.authed.spec.ts`), not on the local stack.
- Not run, by the owner's decision: the chat that saves all four fields and then shows them on the profile page. Whether a real model maps the onboarding prompt's wording ("1-2 weeks", "just exploring") to the stored timeline values is therefore untested. A value outside the four is refused by the tool's schema, not stored.
- Not changed: the onboarding prompt in `packages/ai/src/prompts.ts`. The tool's field descriptions carry the stored values.
