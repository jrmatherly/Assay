---
paths:
  - "apps/web/components/**"
  - "apps/web/hooks/**"
  - "apps/web/app/**/*.tsx"
  - "apps/web/app/api/user/profile/**"
  - "apps/web/lib/constants.ts"
  - "apps/web/public/sw.js"
  - "packages/ui/**"
---

# Web UI

## Where things live

- `apps/web/components/canvas/`: jobs canvas, job cards (keyboard navigable in compare mode), filter bar
- `apps/web/components/chat/`: chat panel, messages, input, tool approval, agent status
- `apps/web/components/layout/`: sidebar, split-screen layout, chat shell
- `apps/web/components/settings/`: settings page cards (AI model, API keys, subscription and others). `BestForMeCard` saves `preferences.autoEvaluateBestForMe` (off unless `true`) with a native `role="switch"` checkbox, since `packages/ui` has no Switch. Test: `apps/web/lib/__tests__/best-for-me-card.test.ts`.
- `apps/web/components/profile/`: Profile page cards. `JobPreferencesCard` edits the job search preferences, skills to use and deal-breakers in place, alongside the chat. Its rules are in `apps/web/lib/job-preferences.ts`: a save sends only the keys that changed, null for a cleared one (the settings route deletes it), and a stored value outside the fixed choices (an old chat value such as `"full-time"`) stays shown and checked until the user removes it. Text typed in a list field but not added is added on Save (`commitPending`), so a deal-breaker is never silently dropped. What Save does is the pure `planSave` (invalid, unchanged or save with the patch), so it is testable without a DOM. Each list is deduplicated ignoring case when loaded, because items are keyed by value and the chat or the PATCH can store one twice. Both Profile cards read a refused save through `saveErrorMessage` (`apps/web/lib/save-error.ts`): a 400 shows the route's reason, a 401 asks to sign in again, and a 429 shows nothing of its own because `RateLimitInterceptor` already toasts it. After a save it keeps the saved values itself, because the page loads with `fetch`, not React Query, and its reload would blank the page. Tests: `job-preferences.test.ts`, `job-preferences-card.test.ts`, and the Profile e2e spec.
- `EvaluationPrioritiesCard` (`apps/web/components/profile/`) edits `preferences.evaluationWeights`, the same map the chat's `learnPreference` writes. A stored map may be partial and fractional, so the card shows each factor's saved weight or its default and its share of the total, which is what `resolveWeights` scores with. Save sends the full map and stays off until a weight changes (`weightsChanged`): an untouched Save would store the defaults as the user's own and mark every score stale. "Reset to defaults" sends `null`. The factors, their plain names, descriptions, "AI"/"Rules" tags and default weights come from `EVALUATION_DIMENSIONS` (`packages/utils/src/evaluation-dimensions.ts`), which the evaluation card reads too. Tests: `evaluation-priorities.test.ts`, `evaluation-priorities-card.test.ts`.
- `apps/web/components/shared/`: reusable components (dialogs, error states, keyboard shortcuts, theme-toggle, rate-limit-interceptor, Uppy upload components)
- `apps/web/components/onboarding/`: new user onboarding flow
- `apps/web/lib/constants.ts`: shared constants (AI limits, free-tier caps, canvas settings)
- A screen decides whether to show the user as Pro with `hasProAccess(subscriptionStatus, isAnonymous)` (`apps/web/lib/payments.ts`), the server's `hasPaidAccess` rule on the build-time payments flag. `/api/user/profile` returns `isAnonymous` for it.
- Which sign-in methods a screen offers (login buttons, the email form, the connected-accounts rows, the onboarding LinkedIn step, the set-password card) comes from `signInOptions` and `connectedAccountProviders` in `apps/web/lib/sign-in-options.ts`, never from a provider id tested in the component (`.claude/rules/auth-guests.md`).
- `packages/ui/src/`: ShadCN components, one file each, imported as `@ever-hust/ui/<name>` (for example `@ever-hust/ui/alert-dialog`). No barrel file.
- `apps/web/app/(admin)/admin/loading.tsx`: skeleton shown while admin pages load
- `UserAvatar` (`apps/web/components/shared/user-avatar.tsx`) shows the uploaded photo (`users.photo_url`) before the sign-in provider's picture, then Gravatar, then initials. With the provider's first, an upload never showed in the sidebar. Test: `apps/web/lib/__tests__/user-avatar-sources.test.ts`. After an upload the profile page calls the session's `refetch({ query: { disableCookieCache: true } })`, because the session is cached in a cookie for five minutes and the sidebar reads the photo from it.
- The location filter (`apps/web/components/canvas/address-autocomplete.tsx`) suggests regions through Places API (New) (`AutocompleteSuggestion.fetchAutocompleteSuggestions`), not the legacy `AutocompleteService`: Google Cloud projects created since October 2026 can't enable Places API (Legacy). A failed call leaves a plain text input. Its footer is the "Google Maps" text attribution (`translate="no"`, 12px or more, #5E5E5E or white). Test: `apps/web/lib/__tests__/address-autocomplete.test.ts`.
- "Best for me" lists through `selectBestForMe` (`apps/web/lib/best-for-me.ts`): the user's stored fit score first, then `profileMatchScore` for unscored jobs (0–100 from the profile through `matchProfile`, `apps/web/lib/match-profile.ts`: title 35, from `preferences.targetRoles` when set (a job title must hold every word of one role; level words are stripped only when two lexemes remain, so "Staff Engineer" and "Head of Product" stay whole), else any word of the headline, skills 7×5 (up to `MATCH_SKILLS_MAX` = 80 distinct (100 measured 319 ms against a 300 ms budget) by `normalizeSkill`: profile, then CV skills, with room kept for up to 10 of `preferences.targetSkills`; a skill counts when the job lists it, through `job_search_terms.skill_keys` or, for a job without a side row, its stored skills, or when its title or description mentions it through `job_search_terms.terms`, unless more than `MENTION_UBIQUITY_MAX` = 20% of jobs mention it; `skillPointsTable` in `best-for-me.ts`, joined on `jobs.id`; tests in `best-for-me.integration.test.ts`), remote 10 (from the evaluation's `scoreRemote` table through `remoteFit`, `round((score − 1) / 4 × 10)`, on `work_mode`, else `is_remote` for a row the backfill has not reached: for a remote preference, remote 10, hybrid or not stated 5, on-site 3; test `best-for-me.test.ts`), location 10, level 5, salary floor 5; left out of the order when the profile is empty, never a literal, which Postgres reads as a column position), then `date_posted` newest first with undated jobs last, then the id, so two requests and "Load more" pages keep one order. Jobs the user hid are left out of the list and the total. Why: the old order put undated jobs first in no fixed order, so the list changed on every load. The route also returns `profileEmpty` and `autoEvaluate`. Arrays reach the SQL as one `sql.param(...)`: a bare JS array in a `sql` template expands into a parameter list. Tests: `apps/web/lib/__tests__/match-profile.test.ts`, and `apps/web/lib/__tests__/best-for-me.integration.test.ts` on a real Postgres (opt-in `BEST_FOR_ME_IT_DATABASE_URL`, its own CI step, it empties `jobs`).
- On the Jobs page "Best for me" list a job card shows the stored fit band pill, label and colours from `BAND_META` (`apps/web/components/canvas/evaluation-bands.ts`, apart from the evaluation card so the job card does not pull the lazily loaded card into its bundle; `fitBand` from `GET /api/user/recommended-jobs`; search results carry none). When `fitStale` is true the pill turns grey with "Scored before your profile changed" and a small "Evaluate again" button, which calls `setInitialPrompt(..., true)` and pushes `/dashboard`, the only page that renders the evaluation card. It stays quiet because one profile edit marks every scored card. An unscored Best for me card (it carries `matchScore`, which search results never do) shows "Not scored yet" and an "Evaluate" button with the same prompt and `/dashboard` push. When the list's `profileEmpty` is true, `BestForMeNote` (`apps/web/components/canvas/best-for-me-note.tsx`) links to `/profile` above the list. Tests: `apps/web/lib/__tests__/job-card-fit.test.ts`, which also fails if the job card loads the evaluation card, and `jobs-canvas-best-for-me.test.ts`.
- The root layout renders Vercel's `Analytics` and `SpeedInsights` only when `VERCEL` is set. Their scripts exist only on Vercel.

## Hooks (`apps/web/hooks/`)

- `useCanvasSync`: jobs canvas state, syncs AI tool results to the canvas
- `useRealtimeJobs`: Supabase Realtime subscription for live job updates, reconnects 3 times with exponential backoff
- `useFavorites`: favorite job management
- `useChatPersistence`: chat session persistence
- `useKeyboardShortcuts`: global keyboard shortcuts
- `useAutoEvaluate`: Best for me automatic evaluation on the Jobs page, a thin wrapper over `runAutoEvaluate` (`apps/web/lib/auto-evaluate.ts`). It POSTs `/api/user/recommended-jobs/evaluate` once each time Best for me opens with `autoEvaluate` true, follows a run already `in_flight` (the route returns its job ids), and reloads the first page every 15 s, at most 12 times, until each started job is scored or no longer on page 1. It stops once the user loads a second page, since a reload would drop it. Best for me "Load more" takes its offset from the jobs still shown (`bestForMeOffset`, `apps/web/lib/job-list.ts`), because the server leaves hidden jobs out, and appends with `appendUnique`, because a job scored between pages moves up. Test: `apps/web/lib/__tests__/auto-evaluate.test.ts`.
- `useReferralRedeem`: redeems a referral code stored in localStorage after sign-in

The chat and canvas hooks carry invariants listed in `.claude/rules/ai-chat.md`.

## Safety rules

- Custom skill input is sanitized on both sides: in the onboarding dialog, and server-side where the profile PATCH schema strips HTML tags. This prevents stored XSS.
- JSON-LD: a page that emits structured data escapes `<` in the serialized JSON (`JSON.stringify(jsonLd).replace(/</g, "\\u003c")`, as `apps/web/app/(dashboard)/jobs/[id]/page.tsx` does), so crafted job data containing `</script>` cannot break out of the script tag.
- `/pricing`, `/privacy`, `/terms`, `/about` and `/contact` redirect (307) to the docs site on the same origin, `/docs/<page>/` (`apps/web/lib/docs-redirects.ts`, used by `next.config.ts`). `/docs/api` is a docs page and never reaches the app. A link to any of these is a plain `<a>`, not a Next `Link`: the target is a static page served by the docs image, not a Next.js page, so a `Link`'s RSC fetch has nothing to load. Test: `apps/web/lib/__tests__/docs-redirects.test.ts`. The docs site's own rules are in `.claude/rules/docs-site.md`.
- The service worker (`apps/web/public/sw.js`) has `push` and `notificationclick` handlers for Web Push, and offline caching with a precached `/offline` page.

## End-to-end specs

- The end-to-end suite usually runs only in CI. Before pushing a change to what a route returns or a page shows, search `tests/e2e/` for that route or text and update the specs in the same commit.
