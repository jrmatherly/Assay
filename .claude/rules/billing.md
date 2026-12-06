---
paths:
  - "packages/stripe/**"
  - "apps/web/app/api/stripe/**"
  - "apps/web/lib/stripe-webhook-idempotency.ts"
  - "apps/web/lib/payments.ts"
  - "apps/web/lib/pro-pricing.ts"
  - "packages/ai/src/credits*.ts"
---

# Billing

Who gets the Pro tier, the free limits and the rate limiters are in `.claude/rules/api-routes.md` ("Subscription tiers"). What a screen shows with payments off is in `.claude/rules/web-ui.md` (`apps/web/lib/payments.ts`), and the two-flag test rule is in `.claude/rules/unit-tests.md`.

## The app marker

- Both checkouts stamp `HUST_APP_MARKER` (`app: "hust"`, `packages/stripe/src/checkout.ts`) into the session metadata. The subscription checkout stamps the subscription's metadata too.
- The webhook acts on a completed checkout only when it carries the marker. `parseWebhookEvent` returns null without it, and the route grants a top-up only for `type: "credits"` with `app: "hust"`.
- Why: the upstream code assumes a Stripe account shared with other products, so the webhook can receive their checkouts.
- Tests: `packages/stripe/src/checkout.test.ts`, `packages/stripe/src/credits-checkout.test.ts`, `packages/stripe/src/webhook.test.ts`.

## Plans and the subscription checkout

- `PLANS` (`packages/stripe/src/plans.ts`) sells Pro monthly and annual. Quarterly sits in `GATED_PLANS`, with no Stripe price. `checkoutSchema` accepts `monthly` or `annual` only, and `createCheckoutSession` throws for any other plan. Tests: `packages/stripe/src/plans.test.ts`, `packages/stripe/src/checkout.test.ts`, `apps/web/lib/__tests__/api-schemas.test.ts`.
- The yearly price comes from `yearlyMonthlyUsd`, which uses integer maths. Never `Math.floor(m * 0.7)`, which is off by one for some prices. Test: `packages/stripe/src/plans.test.ts`.
- The checkout starts a `CLOUD_TRIAL_DAYS` (90) trial and sets `payment_method_collection: "always"`, because a trial that takes no card could be restarted without end. Stripe Tax is on only for `STRIPE_AUTOMATIC_TAX=true`. Test: `packages/stripe/src/checkout.test.ts`.
- The prices shown in the app come from `apps/web/lib/pro-pricing.ts`, pinned to `PLANS` by `apps/web/lib/__tests__/pro-pricing.test.ts`. The docs pricing page reads `plans.ts` too (`.claude/rules/docs-site.md`).

## Credit packs

- `CREDIT_PACKS` (`packages/stripe/src/credits-checkout.ts`) are $5, $12 and $30 for 5,000, 12,000 and 30,000 credits. Test: `packages/stripe/src/credits-checkout.test.ts`.
- A pack's price is resolved in this order. First `STRIPE_CREDITS_<PACK>_PRICE_ID` when set. Then an active price with the pack's `lookupKey`. Otherwise a new price is created under the credits product. Only `STRIPE_SECRET_KEY` is needed. The test covers the lookup and the create, and no test covers the env override.
- The credits product is found by `metadata["hust_credits"]:"1"`. Stripe's search syntax takes double quotes only. Why: single quotes were a 400 that the catch swallowed, and each call then created a duplicate product. Test: `packages/stripe/src/credits-checkout.test.ts`.

## The webhook (`apps/web/app/api/stripe/webhook/route.ts`)

- Authentication is the signature, as `.claude/rules/api-routes.md` lists.
- Each event is claimed with `claimEventStatus` (`apps/web/lib/stripe-webhook-idempotency.ts`), an insert into `stripe_webhook_events`. A `duplicate` answers 200 and runs nothing. An `unverified` claim (the insert failed for another reason) is processed anyway, so a webhook is never dropped.
- A unique violation is recognised on the error or on its `cause`. Why: Drizzle wraps the driver error, the code sat on `.cause`, and retries were processed twice. Test: `apps/web/lib/__tests__/webhook-idempotency.test.ts`.
- Before any 500 the route calls `releaseEvent` with this delivery's `claimedAt`, after an `unverified` claim too. It deletes only the row with that claim time, never another delivery's. Why: a claim left behind turned Stripe's retry into a duplicate, and a paid top-up was never credited. Test: `apps/web/lib/__tests__/stripe-webhook-route.test.ts`.
- A top-up's credit row is keyed by its Checkout Session. `grantCredits` takes `stripeTopUpKey(session.id ?? event.id)` as its idempotency key, writes it to `period_key` under the `credit_tx_grant_unique` index and skips a repeat with ON CONFLICT DO NOTHING. Why: a grant that committed while its reply was lost was granted again on the retry. Tests: `packages/ai/src/credits.test.ts`, and the lost-reply and same-session cases in `apps/web/lib/__tests__/stripe-webhook-route.test.ts`.
- `credit_tx_grant_unique` is a `uniqueIndex` in `packages/db/src/schema/credit-transactions.ts` (the push rule is in `.claude/rules/database.md`).
- The daily cleanup removes `stripe_webhook_events` rows after 7 days, and nothing references that table. Test: `packages/triggers/src/work/cleanup.test.ts`.
