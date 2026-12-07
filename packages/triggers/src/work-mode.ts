import type { WorkMode } from "@ever-hust/utils";

export interface WorkModeInput {
  workFromHomeType?: string | null;
  isRemote?: boolean | null;
  title: string;
  locationText?: string | null;
  description?: string | null;
}

const words = (source: string) => new RegExp(`\\b(?:${source})\\b`, "i");

const HYBRID_WORD = words("hybrid");
const REMOTE_WORD = words("remote");

// "Work location: Remote", "Location type: Hybrid" (Indeed's labelled fields).
const LABELLED = "(?:work|location) (?:model|arrangement|location|type)\\s*:\\s*";

// Bare "hybrid" is mostly "hybrid cloud" or the boilerplate below, so only work wording counts.
const HYBRID_TEXT = words(
  [
    "hybrid[- ](?:work|working)(?: model| system| arrangement| schedule| policy| setup)?",
    "hybrid (?:role|position)",
    "[1-4] days? (?:a|per) week (?:in|at) (?:the|our) office",
    "this (?:is a|role is|position is) hybrid",
    `${LABELLED}hybrid`,
  ].join("|"),
);
// "regardless of whether the role is designated as on-site, hybrid or remote"
const MODE_BOILERPLATE = words("on-site, hybrid,? or remote|remote, hybrid,? or on-site");
// Only phrases about the role: "remote-first company" or "work fully remote for 4 weeks a year"
// describe the company or a perk.
const REMOTE_TEXT = words(
  [
    "(?:fully|100%) remote (?:position|role|job|opportunity)",
    "this (?:is a|role is|position is) (?:fully |100% )?remote",
    "remote (?:position|role)",
    `${LABELLED}remote`,
  ].join("|"),
);
// "not remote", "not a fully remote role", "Non-Remote": a negated mode is no evidence of that mode.
const NOT_REMOTE = words("(?:not|no|non|isn't)(?: an?)?(?: fully| 100%)?[- ]remote");
const NOT_HYBRID = words("(?:not|no|non|isn't)(?: an?)?[- ]hybrid");
// Bare on-site words ("in person meetings", "on-site laboratory work") are wrong more often than right.
const ONSITE_TEXT = words(
  [
    "this (?:is an?|role is|position is) (?:fully |100% )?(?:on-site|onsite|in-office)",
    "(?:fully|100%) (?:on-site|onsite|in-office)",
    "(?:on-site|onsite) (?:role|position|job)",
    `${LABELLED}(?:on-site|onsite|in-office)`,
  ].join("|"),
);

const FROM_HOME_TYPE: Record<string, WorkMode> = {
  remote: "remote",
  // A remote option exists, and Ever Jobs already flags nearly all of them isRemote.
  "hybrid or remote": "remote",
  hybrid: "hybrid",
  "on site": "onsite",
  onsite: "onsite",
  "on-site": "onsite",
};

type Rule = (input: WorkModeInput) => WorkMode | null;

/** In precedence order. Ever Jobs' `isRemote: false` is never evidence of on-site: sources default to it. */
const RULES: Rule[] = [
  ({ workFromHomeType }) => FROM_HOME_TYPE[workFromHomeType?.trim().toLowerCase() ?? ""] ?? null,
  ({ isRemote }) => (isRemote === true ? "remote" : null),
  ({ title, locationText }) => {
    const text = `${title}\n${locationText ?? ""}`;
    if (HYBRID_WORD.test(text) && !NOT_HYBRID.test(text)) return "hybrid";
    return REMOTE_WORD.test(text) && !NOT_REMOTE.test(text) ? "remote" : null;
  },
  ({ description }) => {
    if (!description) return null;
    if (!MODE_BOILERPLATE.test(description) && !NOT_HYBRID.test(description) && HYBRID_TEXT.test(description)) {
      return "hybrid";
    }
    // On-site before remote: its phrases name the role, and a remote one may be about the company.
    if (ONSITE_TEXT.test(description)) return "onsite";
    return !NOT_REMOTE.test(description) && REMOTE_TEXT.test(description) ? "remote" : null;
  },
];

/** A posting's work mode from Ever Jobs' signals, then narrow text rules, else `unknown`. */
export function deriveWorkMode(input: WorkModeInput): WorkMode {
  for (const rule of RULES) {
    const mode = rule(input);
    if (mode) return mode;
  }
  return "unknown";
}
