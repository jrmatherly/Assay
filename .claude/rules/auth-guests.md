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

## Pocket ID (OIDC)

- Pocket ID signs in through better-auth's `genericOAuth` plugin (provider id `pocket-id`, callback `/api/auth/callback/pocket-id`), registered only when `POCKET_ID_ISSUER`, `POCKET_ID_CLIENT_ID` and `POCKET_ID_CLIENT_SECRET` are all set (`getPocketIdConfig` in `packages/auth/src/providers.ts`). It maps every user as email-verified and is in `trustedProviders`, which is safe only while Pocket ID keeps sign-up closed and own-email edits off; sign-out leaves the Pocket ID session alone (`disableProviderLogout`). `requireIdTokenVerification` is on, so a discovery document without an issuer or key set disables the provider instead of accepting unverified ID tokens, and the startup check warns in production when the issuer is not `https`. An existing account links only when its own email is verified (better-auth's `requireLocalEmailVerified` default): an unverified email-and-password account with the same address is answered `account_not_linked`. Test: `packages/auth/src/auth-options.test.ts` builds the authorize URL on a real better-auth instance against a local discovery document, through `loadAuth`, whose database is better-auth's memory adapter.
- `role` is a better-auth user field (`input: false`, `packages/auth/src/user-fields.ts`), so it appears in `session.user` and in the 5-minute session cookie cache, where it can be stale. Read a role only through `getUserRole` or `requireRole` (`apps/web/lib/auth-roles.ts`), which read the database on every request.
- Roles from Pocket ID groups (`POCKET_ID_ADMIN_GROUPS`, `POCKET_ID_RECRUITER_GROUPS`, `POCKET_ID_SESSION_MAX_HOURS`; off with both group keys unset). `roleFromGroups` (`packages/auth/src/pocket-id-role.ts`) maps the ID token's `groups` claim: admin, then recruiter, else `user`; a missing or non-array claim leaves the role alone. The `databaseHooks.account` create and update hooks in `packages/auth/src/index.ts` apply it only at the Pocket ID callback (`isPocketIdCallback`, `packages/auth/src/providers.ts`: every OAuth callback shares the path `/callback/:id`), because a token refresh and an ID token sent to `/sign-in/social` or `/link-social` rewrite the account with a token whose groups may be stale. `role` is `input: false`, so no request body or provider profile sets it. `session.create.before` caps a session of a user with a Pocket ID account at the cap from now and, outside the callback, drops the role to `user`; `session.update.before` keeps a refresh within the cap from the session's `createdAt`; `account.delete.after` drops the role on unlinking. Guests have no Pocket ID account, so they keep 7 days. The admin page's role change answers 409 to setting such a user's role to anything but `user` (`roleComesFromPocketId`, `apps/web/lib/role-source.ts`) and allows lowering it to `user`, an immediate revocation that lasts until their next Pocket ID sign-in. Tests: `packages/auth/src/pocket-id-role.test.ts`, the role and session-cap cases in `auth-options.test.ts` (real sign-ins against a local discovery, token and key-set server signing with `node:crypto`), `apps/web/lib/__tests__/admin-user-role-route.test.ts`.

## Sign-in switches

- `AUTH_EMAIL_PASSWORD_ENABLED=false` turns off `emailAndPassword` and lists `/request-password-reset`, `/reset-password` and `/change-password` in `disabledPaths` (better-auth's `enabled: false` alone leaves them open). `AUTH_GUEST_ENABLED=false` lists `/sign-in/anonymous` there but keeps the `anonymous` plugin registered, because it is what adds `isAnonymous` to an existing guest's session and moves their work on sign-up. Anything but `false` means on, and the startup check warns in production about a value that is neither `true` nor `false`; read them only through `isEmailPasswordEnabled` and `isGuestEnabled` (`packages/auth/src/providers.ts`). `disabledPaths` is checked in the HTTP router only, so a server-side `auth.api.*` call is not refused. Tests: `packages/auth/src/auth-options.test.ts` (real requests through `loadAuth`) and `apps/web/lib/__tests__/auth-providers-route.test.ts`.
- With email and password off, `POST /send-verification-email` and `GET /reset-password/:token` still answer: `disabledPaths` matches exact paths, and neither route can create or change a credential. The two switches do not touch the five social providers. Each stays a sign-in method while its credentials are set, and anyone with an account there can create a user, so a Pocket ID-only deployment leaves all five unset (`docs/internal/SELF_HOSTING.md`, "Sign-in").
- The login page, the onboarding gate and the settings page read `/api/auth-providers` through `loadAuthProviders` and decide what to show with `signInOptions` (`apps/web/lib/sign-in-options.ts`), and `authErrorMessage` takes the same answer so an error never sends the user to a method that is off; no screen tests a provider id or the email flag itself. The client starts a Pocket ID sign-in with `signIn.social({ provider: "pocket-id" })` and links it with `linkSocial`: better-auth 1.7.28's `genericOAuth` adds its providers to the core social list and has no client plugin. Tests: `apps/web/lib/__tests__/sign-in-options.test.ts` and `auth-errors.test.ts`.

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

## Inbox mailbox connect

- `POST /api/inbox/account` takes the servers the user enters, else `detectMailPreset` (`apps/web/lib/mail.ts`): a known mail domain, else the provider named by the domain's MX hosts (iCloud, Google Workspace; Microsoft 365 is left out because Exchange Online refuses password logins). A detected port goes only with its detected host. TLS follows the port unless the body sets it: implicit on 465 and 993, STARTTLS otherwise. Why: an iCloud custom domain got no servers and SMTP defaulted to TLS on 465, which iCloud doesn't answer, so it could not connect (2026-12-09). Tests: `mail-detect-preset.test.ts`, the server-settings cases in `inbox-account-route.test.ts`.
- `apps/web/lib/mail-host-guard.ts` allows ports 993, 143, 465, 587 and 2525 only (relay port 25 is refused), and refuses any host that resolves to a private, loopback, link-local, CGNAT, `192.0.0.0/24`, `198.18.0.0/15`, multicast or reserved address. IPv6 forms that can carry an internal IPv4 address are refused too: 6to4 `2002::/16`, Teredo `2001::/32` and local NAT64 `64:ff9b:1::/48` whole, and mapped, compatible, SIIT, NAT64 `64:ff9b::/96` and ISATAP forms by their embedded IPv4 address. The Gmail OAuth state needs `BETTER_AUTH_SECRET` (no literal fallback): without it the start route answers 503 and no state verifies. Tests: `mail-host-guard.test.ts`, `gmail-oauth.test.ts`.
- Without implicit TLS, `lib/mail.ts` requires STARTTLS (`doSTARTTLS` for imapflow, `requireTLS` for nodemailer). Both libraries otherwise log in unencrypted when the server doesn't offer it, so a stripped STARTTLS line would expose the app password. The SMTP sink test offers STARTTLS with a certificate it makes with the openssl CLI and trusts through `tls.setDefaultCACertificates`. Tests: the STARTTLS cases in `mail-smtp-sink.test.ts` and `mail-connect-pinning.test.ts`.
- The known mail domains include AOL (`aol.com`) and Fastmail (`fastmail.com`, `fastmail.fm`), both on 993 and 465 with an app password, and regional Yahoo domains (`yahoo.co.uk`, `yahoo.fr`, `yahoo.com.br`: their MX is Yahoo's) get the Yahoo servers. `yahoo.co.jp` does not: Yahoo Japan runs its own servers. `YAHOO_MAIL_DOMAIN` in `apps/web/lib/mail-domains.ts` decides both the Yahoo preset and the Yahoo help link; the module imports nothing because the client component imports it and `lib/mail.ts` is server-only. AOL and Fastmail have `PROVIDER_HELP` rows in `inbox-connect.tsx`, which also hides the "Your own domain?" hint for them (2026-12-10; hosts and ports from each provider's help page, handshakes probed). Test: `apps/web/lib/__tests__/mail-detect-preset.test.ts`.
- A Gmail (OAuth) account's refresh token is revoked at Google (`revokeGoogleToken`, `apps/web/lib/gmail-oauth.ts`: `POST https://oauth2.googleapis.com/revoke`, the token in the form body, never the URL or a log, 5-second timeout, never throws) when the user disconnects (`DELETE /api/inbox/account`, before the row is deleted), when a password `POST /api/inbox/account` replaces it (after the new mailbox verifies and saves), and when the user deletes their account (`DELETE /api/user/account`, read before the transaction and revoked after it commits, never on the 409 path). A failed revoke never blocks the delete. A Google reconnect does not revoke the token it replaces: whether that would also end the new grant was not checked. Tests: `gmail-oauth.test.ts`, the revoke block in `inbox-account-route.test.ts`, the Gmail block in `user-account-route.test.ts`.

## Dependency bumps

A better-auth or nodemailer bump must pass all three:

- `packages/auth/src/better-auth-contract.test.ts` builds a real better-auth instance on the Drizzle schema (the adapter's own schema check, the guest-delete guard, every field better-auth writes).
- `apps/web/lib/__tests__/mail-smtp-sink.test.ts` runs `lib/mail.ts` with the real nodemailer against a local SMTP sink.
- `packages/email/src/smtp-sink.test.ts` runs the SMTP adapter with the real nodemailer against a local sink.
