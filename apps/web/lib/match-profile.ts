import { candidateHeadline } from "@ever-hust/ai/tools/candidate-headline";
import { allCandidateSkills } from "@ever-hust/ai/tools/candidate-skills";

/** What Best for me matches unscored jobs against, read from the user's profile. */
export interface MatchProfile {
  skills: string[];
  /**
   * What the job title is matched against: the target roles (a title must hold every word of one;
   * the query uses `stripped` unless it has under two words left, then `whole`), else the headline
   * (`candidateHeadline`) with level words removed, where any shared word counts. Null when neither.
   */
  title: { kind: "roles"; roles: { whole: string; stripped: string }[] } | { kind: "headline"; text: string } | null;
  remote: "remote" | "hybrid" | "onsite" | null;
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
const stripLevels = (s: string): string => s.replace(LEVEL_WORDS, " ").replace(/\s+/g, " ").trim();

function titleOf(targetRoles: unknown, headline: string | null): MatchProfile["title"] {
  const named = strings(targetRoles).filter((r) => r.trim() !== "");
  // Target roles replace the headline, never fall back to it. A role of level words alone
  // ("Senior") names no job, so it is skipped.
  if (named.length > 0) {
    const roles = named.map((r) => ({ whole: r.trim(), stripped: stripLevels(r) })).filter((r) => r.stripped !== "");
    return roles.length > 0 ? { kind: "roles", roles } : null;
  }
  const text = stripLevels(headline ?? "");
  return text ? { kind: "headline", text } : null;
}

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
  const remote = prefs.remotePreference;
  const salaryMin = prefs.salaryMin;
  const currency = prefs.salaryCurrency;

  return {
    skills: rankingSkills(user.skills, cv.skills, prefs.targetSkills),
    title: titleOf(prefs.targetRoles, candidateHeadline(user.headline, cv)),
    remote: remote === "remote" || remote === "hybrid" || remote === "onsite" ? remote : null,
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
    p.title === null &&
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
