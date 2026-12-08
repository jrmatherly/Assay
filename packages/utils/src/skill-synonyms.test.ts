import { COMPOUND_SKILLS, DIRECTED_ALIASES, SKILL_SYNONYM_GROUPS, TEXT_UNSAFE_KEYS } from "./skill-synonyms";
import { LEVEL_WORDS, normalizeSkill, skillWords } from "./skill-terms";

describe("skill synonym data", () => {
  const members = SKILL_SYNONYM_GROUPS.flat();

  it("normalizes every member to a distinct non-empty key, so no key is in two groups", () => {
    const keys = members.map(normalizeSkill);
    expect(keys.every((k) => k !== "")).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("has no member that is a level word", () => {
    expect(members.filter((m) => LEVEL_WORDS.has(normalizeSkill(m)))).toEqual([]);
  });

  it("keys the one-way aliases by normalizeSkill", () => {
    for (const key of Object.keys(DIRECTED_ALIASES)) expect(normalizeSkill(key)).toBe(key);
  });

  it("names compounds of at least two words", () => {
    for (const compound of COMPOUND_SKILLS) expect(skillWords(compound).length).toBeGreaterThanOrEqual(2);
  });

  it("marks as unsafe only a member's key or one of its words", () => {
    const known = new Set(members.flatMap((m) => [normalizeSkill(m), ...skillWords(m)]));
    for (const key of TEXT_UNSAFE_KEYS) expect(known).toContain(key);
  });
});
