import { test } from "node:test";
import assert from "node:assert/strict";
import { CLOUD_TRIAL_DAYS, FREE_LIMITS, PLANS } from "../../../../packages/stripe/src/plans.ts";
import { pricingPlans, pricingStatus } from "./pricing.ts";

test("says nothing is for sale when payments are off, with no price", () => {
  const text = [pricingStatus(false), ...pricingPlans(false)].join(" ");
  assert.match(text, /[Nn]othing is for sale/);
  assert.doesNotMatch(text, /\$\d/);
});
test("lists the plans from packages/stripe when payments are on", () => {
  const text = pricingPlans(true).join("\n");
  assert.match(text, new RegExp(`\\$${PLANS[0]!.price} a month`));
  assert.match(text, new RegExp(`\\$${PLANS[1]!.price} a year`));
  assert.match(text, new RegExp(`${CLOUD_TRIAL_DAYS}-day`));
  assert.match(text, new RegExp(`${FREE_LIMITS.messagesPerDay} chat messages a day`));
  assert.match(text, new RegExp(`${FREE_LIMITS.evaluationsPerDay} job evaluations a day`));
});
