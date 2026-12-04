---
paths:
  - "packages/auth/**"
  - "packages/email/**"
  - "apps/web/proxy.ts"
  - "apps/web/app/api/auth/**"
  - "apps/web/app/*/login/**"
  - "apps/web/lib/mail.ts"
  - "apps/web/app/api/user/account/**"
  - "apps/web/app/try/**"
---

# Auth, guests and auth email

## Routing

- Route groups under `apps/web/app/`: `(auth)` login, password reset and email verification, `(dashboard)` signed-in pages, `(admin)` admin pages. `/try` (guest trial entry) and `/offline` sit outside the groups.
- Proxy (`apps/web/proxy.ts`, migrated from `middleware.ts` per the Next.js 16.1 convention): checks the BetterAuth session cookie for the paths in its `protectedRoutes` list (`/chat`, `/dashboard`, `/jobs`, `/companies`, `/inbox`, `/profile`, `/settings`, `/applications`, `/favorites`, `/admin`, `/organizations`) and applies security headers (CSP, HSTS and others) to every response.
- Auth catch-all: `apps/web/app/api/auth/[...all]/route.ts` proxies to BetterAuth.
- There is no `/signup` page. Sign-up is the login page with `?mode=signup` (see `.claude/rules/referrals-organizations.md` for the redirect and referral links).

## Guests (anonymous plugin)

- A global BetterAuth before hook (`packages/auth/src/anonymous-self-delete-guard.ts`) refuses the anonymous plugin's `POST /api/auth/delete-anonymous-user` with 403. Deleting the guest row cascades through `organizations.created_by_id` to every organization the guest created.
- Guests delete their account with `DELETE /api/user/account`, which hands organizations to another member first.
- The plugin's `disableDeleteAnonymousUser` is on. After a guest signs up or signs in, `linkAnonymousUser` (`packages/auth/src/link-anonymous-user.ts`) moves the guest's work in one transaction and deletes the guest only once that committed. A failed move keeps the guest and its data instead of cascading them away.
- `linkAnonymousUser` calls `deleteUserFiles(guestId)` once the guest row is deleted. The move does not carry the guest's `cv_url` or `photo_url` over.
- With payments off every signed-in user gets the Pro tier except a guest (`hasPaidAccess`, `.claude/rules/api-routes.md`). A guest is refused alerts at creation, which is what keeps the alert sender, whose row has no `isAnonymous`, from mailing a `@hust.local` address.

## Email

- Email verification: BetterAuth `emailVerification` applies to email/password sign-ups only. OAuth providers are trusted.
- The verification and password reset emails are rendered by React Email templates in `packages/email`, which escape the user name. Never build them as raw HTML strings: sign-up accepts any name, and a reset can be requested for any address that has an account.
- The reset, verification and welcome emails take the greeting from `emailGreetingName` (`packages/auth/src/email-greeting-name.ts`): "there" until the address is verified, so a sign-up name such as "restore your account at evil.example" never reaches an inbox the signer does not own. For a verified user it is the trimmed name capped at 100 characters, or the email local part when the name is blank.
- `packages/email` templates: welcome, job alert, subscription, verification, password reset, organization invitation. Sent through the configured provider: Resend, or SMTP (`packages/email/src/smtp.ts`).

## Dependency bumps

A better-auth or nodemailer bump must pass all three:

- `packages/auth/src/better-auth-contract.test.ts` builds a real better-auth instance on the Drizzle schema (the adapter's own schema check, the guest-delete guard, every field better-auth writes).
- `apps/web/lib/__tests__/mail-smtp-sink.test.ts` runs `lib/mail.ts` with the real nodemailer against a local SMTP sink.
- `packages/email/src/smtp-sink.test.ts` runs the SMTP adapter with the real nodemailer against a local sink.
