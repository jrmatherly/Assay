/** The text items of a stored skills list, trimmed, blanks dropped. */
export function cleanSkills(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string").map((s) => s.trim()).filter(Boolean);
}

function dedupe(skills: string[]): string[] {
  const seen = new Set<string>();
  return skills.filter((s) => {
    const key = s.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * One skills list for a drafting tool's prompt: the profile's (`users.skills`), and the CV's only
 * when the profile has none, the same rule as getUserProfile. The CV upload merges the CV's skills
 * into the profile's, so concatenating both repeated every CV skill. Case variants collapse to
 * the first spelling.
 */
export function candidateSkills(profileSkills: unknown, cvSkills: unknown): string[] {
  const profile = cleanSkills(profileSkills);
  return dedupe(profile.length > 0 ? profile : cleanSkills(cvSkills));
}

/**
 * Every skill the candidate can back up, profile first then CV, deduplicated: for grounding checks
 * and CV evidence, where a CV skill the profile lacks (past the merge cap, removed in the editor)
 * must still count.
 */
export function allCandidateSkills(...lists: unknown[]): string[] {
  return dedupe(lists.flatMap(cleanSkills));
}
