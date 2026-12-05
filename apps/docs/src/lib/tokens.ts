import type { Operator } from "./operator.ts";
import { pricingPlans, pricingStatus } from "./pricing.ts";
import { recipients } from "./services.ts";

/** The values of the `@@KEY@@` tokens a page body may use. */
export function tokens(op: Operator): Record<string, string | string[]> {
  return {
    APP_NAME: op.appName,
    APP_HOST: op.appHost,
    OPERATOR_NAME: op.operatorName,
    CONTACT_EMAIL: op.contactEmail,
    GOVERNING_LAW: op.governingLaw,
    DATA_LOCATION: op.dataLocation,
    LEGAL_EFFECTIVE_DATE: op.legalEffectiveDate,
    SOURCE_REPO: op.sourceRepo,
    PRICING_STATUS: pricingStatus(op.paymentsEnabled),
    PRICING_PLANS: pricingPlans(op.paymentsEnabled),
    DATA_RECIPIENTS: recipients(op.services, op),
  };
}
