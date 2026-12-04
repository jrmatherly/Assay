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
- The service worker (`apps/web/public/sw.js`) has `push` and `notificationclick` handlers for Web Push, and offline caching with a precached `/offline` page.
