import { CLOUD_TRIAL_DAYS, FREE_LIMITS, PLANS } from "../../../../packages/stripe/src/plans.ts";

/** The pricing page's opening sentence (spec D16). */
export function pricingStatus(on: boolean): string {
  return on ? "Pro is for sale on this site. Prices are in US dollars." : "Nothing is for sale on this site.";
}

/** The pricing page's list. With payments off it shows no price: plans.ts holds upstream's numbers (spec D16). */
export function pricingPlans(on: boolean): string[] {
  if (!on)
    return [
      "Every signed-in account except a guest account has full access at no charge.",
      "No payment details are asked for.",
      "Plans and prices will be listed on this page before anything is charged.",
    ];
  return [
    ...PLANS.map((p) => `Pro, ${p.name.toLowerCase()}: $${p.price} a ${p.interval}.`),
    `Cloud Pro starts with a ${CLOUD_TRIAL_DAYS}-day free trial.`,
    `Free: ${FREE_LIMITS.messagesPerDay} chat messages a day, ${FREE_LIMITS.searchesPerDay} job searches a day, ${FREE_LIMITS.evaluationsPerDay} job evaluations a day and ${FREE_LIMITS.coverLettersPerWeek} cover letter a week.`,
  ];
}
