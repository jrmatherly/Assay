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
- `apps/web/components/settings/`: settings page cards (AI model, API keys, subscription and others)
- `apps/web/components/shared/`: reusable components (dialogs, error states, keyboard shortcuts, theme-toggle, rate-limit-interceptor, Uppy upload components)
- `apps/web/components/onboarding/`: new user onboarding flow
- `apps/web/lib/constants.ts`: shared constants (AI limits, free-tier caps, canvas settings)
- A screen decides whether to show the user as Pro with `hasProAccess(subscriptionStatus, isAnonymous)` (`apps/web/lib/payments.ts`), the server's `hasPaidAccess` rule on the build-time payments flag. `/api/user/profile` returns `isAnonymous` for it.
- Which sign-in methods a screen offers (login buttons, the email form, the connected-accounts rows, the onboarding LinkedIn step, the set-password card) comes from `signInOptions` and `connectedAccountProviders` in `apps/web/lib/sign-in-options.ts`, never from a provider id tested in the component (`.claude/rules/auth-guests.md`).
- `packages/ui/src/`: ShadCN components, one file each, imported as `@ever-hust/ui/<name>` (for example `@ever-hust/ui/alert-dialog`). No barrel file.
- `apps/web/app/(admin)/admin/loading.tsx`: skeleton shown while admin pages load
- `UserAvatar` (`apps/web/components/shared/user-avatar.tsx`) shows the uploaded photo (`users.photo_url`) before the sign-in provider's picture, then Gravatar, then initials. With the provider's first, an upload never showed in the sidebar. Test: `apps/web/lib/__tests__/user-avatar-sources.test.ts`. After an upload the profile page calls the session's `refetch({ query: { disableCookieCache: true } })`, because the session is cached in a cookie for five minutes and the sidebar reads the photo from it.
- The location filter (`apps/web/components/canvas/address-autocomplete.tsx`) suggests regions through Places API (New) (`AutocompleteSuggestion.fetchAutocompleteSuggestions`), not the legacy `AutocompleteService`: Google Cloud projects created since October 2026 can't enable Places API (Legacy). A failed call leaves a plain text input. Its footer is the "Google Maps" text attribution (`translate="no"`, 12px or more, #5E5E5E or white). Test: `apps/web/lib/__tests__/address-autocomplete.test.ts`.
- The root layout renders Vercel's `Analytics` and `SpeedInsights` only when `VERCEL` is set. Their scripts exist only on Vercel.

## Hooks (`apps/web/hooks/`)

- `useCanvasSync`: jobs canvas state, syncs AI tool results to the canvas
- `useRealtimeJobs`: Supabase Realtime subscription for live job updates, reconnects 3 times with exponential backoff
- `useFavorites`: favorite job management
- `useChatPersistence`: chat session persistence
- `useKeyboardShortcuts`: global keyboard shortcuts
- `useReferralRedeem`: redeems a referral code stored in localStorage after sign-in

The chat and canvas hooks carry invariants listed in `.claude/rules/ai-chat.md`.

## Safety rules

- Custom skill input is sanitized on both sides: in the onboarding dialog, and server-side where the profile PATCH schema strips HTML tags. This prevents stored XSS.
- JSON-LD: a page that emits structured data escapes `<` in the serialized JSON (`JSON.stringify(jsonLd).replace(/</g, "\\u003c")`, as `apps/web/app/(dashboard)/jobs/[id]/page.tsx` does), so crafted job data containing `</script>` cannot break out of the script tag.
- A link to a path that `next.config.ts` redirects to the marketing or docs site (`/terms`, `/privacy`, `/pricing`, `/about`, `/contact`, `/docs/api`) is a plain `<a>`, not a Next `Link`: a `Link`'s RSC fetch, on prefetch or on click, follows the redirect off-origin and `connect-src` blocks it, which logs a violation. Do not widen the CSP for it.
- The service worker (`apps/web/public/sw.js`) has `push` and `notificationclick` handlers for Web Push, and offline caching with a precached `/offline` page.
