---
paths:
  - "apps/web/app/api/referrals/**"
  - "apps/web/app/api/organizations/**"
  - "apps/web/app/*/referral/**"
  - "apps/web/app/*/organizations/**"
  - "apps/web/app/*/login/**"
  - "apps/web/lib/referral-*.ts"
  - "apps/web/hooks/use-referral-redeem.ts"
  - "apps/web/components/settings/referral-program-card.tsx"
  - "apps/web/components/settings/organization-card.tsx"
  - "apps/web/components/shared/referral-redeem-trigger.tsx"
  - "apps/web/next.config.ts"
  - "packages/db/src/schema/referrals.ts"
  - "packages/db/src/schema/organizations.ts"
  - "packages/email/src/templates/organization-invitation.tsx"
  - "packages/email/src/send.ts"
  - "apps/web/lib/__tests__/referral*.test.ts"
  - "apps/web/lib/__tests__/org-*.test.ts"
---

# Referrals and organizations

## Referral links

- There is no `/signup` page. Sign-up is the login page with `?mode=signup`.
- `buildReferralLink` (`apps/web/lib/referral-link.ts`) gives `<origin>/login?mode=signup&ref=<code>` to `POST /api/referrals/invite` and to the settings referral card.
- The login page stores `ref` in localStorage and `useReferralRedeem` redeems it after sign-in.
- `next.config.ts` redirects `/signup` (307, query kept) to `/login?mode=signup` for links already sent. Links once pointed at `/signup`, opened the not-found page, and no referral was credited.
- Test: `tests/e2e/auth.spec.ts` follows such a link.

## Referral rows and `GET /api/referrals`

- A `referrals` row with no `referred_email` is a placeholder that holds the code the settings referral card shares. An invite row (`POST /api/referrals/invite`) holds a code made for one email.
- `GET /api/referrals` returns the user's oldest pending placeholder (`referred_email` null, status `pending`, ORDER BY id) and creates a new one, with the same collision retry, when none is pending.
- A redeem sets its row to `credited`, so after a friend signs up the card shows a new code. Each code credits one friend: a link copied before a friend used its code keeps that used code.
- Never return the first row of any status with no ORDER BY. That kept the used code on the card, every later friend's redeem failed with "Invalid or already used referral code", and with invite rows it could show a code made for one invited email.
- The route returns `referralCode` on each of the caller's pending invite rows (an email and status `pending`) and null on every other row (credited invites, placeholders). The placeholder's code is only the top-level `referralCode`.
- Tests: `apps/web/lib/__tests__/referrals-get-route.test.ts` covers the placeholder and the codes on the rows.

## Referral invites and the card

- `POST /api/referrals/invite` stores a new referral code for the friend's email and answers 201 `{ referralCode, referralLink, email }`. It sends no email.
- Invite a Friend on the referral card (`apps/web/components/settings/referral-program-card.tsx`, shown at `/referral`) shows that link with Copy and Share buttons and toasts that it is ready to share. Dropping the body and toasting "Referral invite created" meant the friend never got the link (T-3006).
- The card's "Your Referrals" list shows each pending invite's link (`buildReferralLink(window.location.origin, code)`) with Copy and Share buttons labelled "Copy link for <email>" / "Share link for <email>". The link must survive a reload: when it lived only in the card's state after the POST, a reloaded invite showed Pending with no link and the only way out was a second invite for the same email (T-3017).
- `POST /api/referrals/redeem` credits only the referrer (`referral.referrerId`), never the friend. So the card's share text ends "Sign up with my referral link." and its stats line counts "N invite link(s) created". It must not promise "we both earn credits" or count unsent links as "invites sent" (T-3016).
- Tests: `apps/web/lib/__tests__/referral-program-card-invite.test.ts` submits the form against a stubbed fetch, renders pending invites from GET and checks the share text and the stats line. `tests/e2e/authed/referral-invite.authed.spec.ts` runs it against the real route.

## Organization invitations

- `POST /api/organizations/[orgId]/members` stores the invitation, then emails the accept link (`<app>/organizations/invitations/<token>`) with `sendOrganizationInvitationEmail` (idempotency key `org-invitation/<id>/<createdAt ms>`, which Resend honors and SMTP passes on only when `SMTP_IDEMPOTENCY_HEADER` is set) and answers 201 `{ invitation, emailSent, inviteUrl }`.
- A failed send never fails the invite, and its log line never carries the token.
- An inviter without a verified email (a guest) gets no email sent on their behalf.
- The org page says "Invitation sent" only when `emailSent` is true. Otherwise it shows the invite link with a copy button.
- The org name and inviter name are inviter-chosen text going to an address that did not ask for it: the template escapes them, and the subject collapses whitespace and control characters to one space.
- An invitation expires after 7 days but stays `pending` until someone uses it (no job expires it). So the POST answers 400 "An invitation is already pending for this email" only while the latest pending invitation for that address is still valid. An expired one is set to `expired` and a new invitation is created.
- The members GET lists only pending invitations whose `expiresAt` is in the future.
- Tests: `apps/web/lib/__tests__/org-members-invite-route.test.ts` covers both. `tests/e2e/authed/organizations.authed.spec.ts` runs the invite in the browser. It waits out a 429 with the shared helpers in `tests/e2e/helpers/rate-limit.ts` (see `.claude/rules/e2e-tests.md`) and fails at once when the org page shows its error state (T-3018).

## Not-found pages

- `apps/web/app/(dashboard)/organizations/[orgId]/not-found.tsx`: custom 404 for invalid org ids.
- `apps/web/app/(dashboard)/organizations/invitations/[token]/not-found.tsx`: custom 404 for invalid or expired invitations.
