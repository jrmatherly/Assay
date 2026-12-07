import { allCandidateSkills } from "@ever-hust/ai/tools/candidate-skills";

/** What Best for me matches unscored jobs against, read from the user's profile. */
export interface MatchProfile {
  skills: string[];
  /** The headline (else the CV's), level words removed; Postgres tokenises it. "" when none. */
  titleText: string;
  remote: "remote" | "onsite" | null;
  /** Each comma-separated part of the preferred locations. */
  locations: string[];
  levels: string[];
  salaryMinAnnual: number | null;
  salaryCurrency: string | null;
}

// Level has its own signal; left in the title text, "senior" would lift every "Senior …" title.
const LEVEL_WORDS = /\b(senior|junior|jr|sr|lead|principal|staff|mid|entry|intern|head)\b\.?/gi;

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const strings = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).filter((x): x is string => typeof x === "string");

export function matchProfile(user: {
  skills: unknown;
  cvParsedData: unknown;
  preferences: unknown;
  headline: string | null;
}): MatchProfile {
  const cv = record(user.cvParsedData);
  const prefs = record(user.preferences);
  const headline = [user.headline, cv.headline].find((h): h is string => typeof h === "string" && h.trim() !== "");
  const remote = prefs.remotePreference;
  const salaryMin = prefs.salaryMin;
  const currency = prefs.salaryCurrency;

  return {
    skills: rankingSkills(user.skills, cv.skills, prefs.targetSkills),
    titleText: (headline ?? "").replace(LEVEL_WORDS, " ").replace(/\s+/g, " ").trim(),
    remote: remote === "remote" || remote === "onsite" ? remote : null,
    locations: strings(prefs.locations)
      .flatMap((l) => l.split(","))
      .map((l) => l.trim())
      .filter((l) => l.length >= 2)
      .slice(0, 20),
    levels: strings(prefs.roleLevel).map((l) => l.trim().toLowerCase()).filter(Boolean),
    salaryMinAnnual: typeof salaryMin === "number" && salaryMin > 0 ? salaryMin : null,
    salaryCurrency: typeof currency === "string" && currency.trim() ? currency.trim().toUpperCase() : null,
  };
}

export function isEmptyProfile(p: MatchProfile): boolean {
  return (
    p.skills.length === 0 &&
    p.titleText === "" &&
    p.remote === null &&
    p.locations.length === 0 &&
    p.levels.length === 0 &&
    p.salaryMinAnnual === null
  );
}

/**
 * Up to 30 lower-case skills to rank on: the ones the user has first, with room kept for up to 10
 * they want to use, which a long CV list would otherwise push past the cut.
 */
function rankingSkills(profile: unknown, cv: unknown, target: unknown): string[] {
  const have = allCandidateSkills(profile, cv).map((s) => s.toLowerCase());
  const want = allCandidateSkills(target)
    .map((s) => s.toLowerCase())
    .filter((s) => !have.includes(s))
    .slice(0, 10);
  return [...have.slice(0, 30 - want.length), ...want];
}
