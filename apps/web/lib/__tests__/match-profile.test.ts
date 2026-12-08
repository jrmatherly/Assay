import { MATCH_SKILLS_MAX, isEmptyProfile, matchProfile } from "../match-profile";

const empty = { skills: null, cvParsedData: null, preferences: null, headline: null };

describe("matchProfile", () => {
  const keysOf = (p: ReturnType<typeof matchProfile>) => p.skills.map((s) => s.keys[0]);

  it("unions profile and CV skills, deduped across case and separators", () => {
    const p = matchProfile({
      ...empty,
      skills: ["Go", "go", "TypeScript", "Node.js"],
      cvParsedData: { skills: ["typescript", "Rust", "node-js"] },
    });
    expect(keysOf(p)).toEqual(["go", "typescript", "node js", "rust"]);
  });

  it("gives each skill its aliases' keys, typed forms and text terms", () => {
    const p = matchProfile({ ...empty, skills: ["Generative AI (GenAI)", "Go", "R", "Vendor Risk Management"] });
    expect(p.skills).toEqual([
      {
        keys: ["generative ai genai", "generative ai", "genai"],
        raws: ["generative ai (genai)", "generative ai", "genai"],
        textTerms: [["generative ai", "ai genai"], ["generative ai"], ["genai"]],
      },
      // Go itself is under three letters, so only its synonym Golang is found in text.
      { keys: ["go", "golang"], raws: ["go", "golang"], textTerms: [["golang"]] },
      // Under three letters with no synonym: listed skills only, no text terms.
      { keys: ["r"], raws: ["r"], textTerms: [] },
      { keys: ["vendor risk management"], raws: ["vendor risk management"], textTerms: [["vendor risk", "risk management"]] },
    ]);
  });

  // One mention of "GenAI" must not count for two of the user's skills.
  it("gives an alias to the first skill that has it", () => {
    const p = matchProfile({ ...empty, skills: ["GenAI", "Generative AI (GenAI)", "Python", "Python (Advanced)"] });
    expect(p.skills.map((s) => s.keys)).toEqual([["genai", "generative ai"], ["generative ai genai"], ["python"], ["python advanced"]]);
  });

  it("ranks a skill and its synonym as one skill", () => {
    const p = matchProfile({ ...empty, skills: ["Postgres", "PostgreSQL"] });
    expect(p.skills.map((s) => s.keys)).toEqual([["postgres", "postgresql"]]);
  });

  it("ranks on the skills the user wants to use too, after the ones they have", () => {
    const p = matchProfile({
      ...empty,
      skills: ["Go"],
      cvParsedData: { skills: ["SQL"] },
      preferences: { targetSkills: ["Rust", "go"] },
    });
    expect(keysOf(p)).toEqual(["go", "sql", "rust"]);
  });

  it("keeps room for up to 10 skills to use when the skills a user has fill the list", () => {
    const have = Array.from({ length: 120 }, (_, i) => `s${i}`);
    const p = matchProfile({ ...empty, skills: have, preferences: { targetSkills: ["Rust", "s1"] } });
    expect(p.skills).toHaveLength(MATCH_SKILLS_MAX);
    expect(MATCH_SKILLS_MAX).toBe(80);
    expect(keysOf(p).slice(-1)).toEqual(["rust"]);
    expect(keysOf(p)).toContain("s1");
  });

  it("takes the headline and drops level words", () => {
    expect(matchProfile({ ...empty, headline: "Senior Node.js Engineer" }).title).toEqual({ kind: "headline", text: "Node.js Engineer" });
    expect(matchProfile({ ...empty, headline: "Lead / Principal Data Scientist" }).title).toEqual({
      kind: "headline",
      text: "/ Data Scientist",
    });
  });

  it("falls back to the CV headline", () => {
    expect(matchProfile({ ...empty, cvParsedData: { headline: "Staff Backend Engineer" } }).title).toEqual({
      kind: "headline",
      text: "Backend Engineer",
    });
    expect(matchProfile({ ...empty, headline: "  " }).title).toBeNull();
  });

  it("uses target roles instead of the headline, each with level words stripped beside it", () => {
    const p = matchProfile({ ...empty, headline: "Data Analyst", preferences: { targetRoles: ["Senior Platform Engineer"] } });
    expect(p.title).toEqual({ kind: "roles", roles: [{ whole: "Senior Platform Engineer", stripped: "Platform Engineer" }] });
  });

  // Stripped to "Engineer" it would match a third of all jobs; the query keeps it whole.
  it("keeps the whole role beside one stripped to a single word", () => {
    const p = matchProfile({ ...empty, preferences: { targetRoles: ["Staff Engineer"] } });
    expect(p.title).toEqual({ kind: "roles", roles: [{ whole: "Staff Engineer", stripped: "Engineer" }] });
  });

  // Target roles replace the headline, never fall back to it: a role of level words names no job.
  it("skips a role made only of level words, without falling back to the headline", () => {
    expect(matchProfile({ ...empty, preferences: { targetRoles: ["Senior"] } }).title).toBeNull();
    expect(matchProfile({ ...empty, headline: "Go engineer", preferences: { targetRoles: ["Senior"] } }).title).toBeNull();
    expect(matchProfile({ ...empty, headline: "Go engineer", preferences: { targetRoles: [] } }).title).toEqual({
      kind: "headline",
      text: "Go engineer",
    });
  });

  it("maps remote preference", () => {
    const remote = (remotePreference: unknown) => matchProfile({ ...empty, preferences: { remotePreference } }).remote;
    expect(remote("remote")).toBe("remote");
    expect(remote("onsite")).toBe("onsite");
    expect(remote("hybrid")).toBe("hybrid");
    expect(remote("any")).toBeNull();
    expect(remote(undefined)).toBeNull();
  });

  it("splits locations on commas", () => {
    expect(matchProfile({ ...empty, preferences: { locations: ["Berlin, Germany", " ", "NY"] } }).locations).toEqual([
      "Berlin",
      "Germany",
      "NY",
    ]);
  });

  it("expands a US or UK spelling to its group, ignoring case", () => {
    expect(matchProfile({ ...empty, preferences: { locations: ["us"] } }).locations).toEqual([
      "US",
      "USA",
      "United States",
    ]);
    expect(matchProfile({ ...empty, preferences: { locations: ["London, united kingdom"] } }).locations).toEqual([
      "London",
      "UK",
      "GB",
      "United Kingdom",
    ]);
  });

  it("accepts roleLevel as text or a list", () => {
    expect(matchProfile({ ...empty, preferences: { roleLevel: "Senior" } }).levels).toEqual(["senior"]);
    expect(matchProfile({ ...empty, preferences: { roleLevel: ["Mid", "Lead"] } }).levels).toEqual(["mid", "lead"]);
  });

  it("reads the salary floor and currency", () => {
    const p = matchProfile({ ...empty, preferences: { salaryMin: 120000, salaryCurrency: "usd" } });
    expect(p).toMatchObject({ salaryMinAnnual: 120000, salaryCurrency: "USD" });
  });

  it("is empty with no skills, headline or preferences", () => {
    expect(isEmptyProfile(matchProfile(empty))).toBe(true);
    expect(isEmptyProfile(matchProfile({ ...empty, skills: ["Go"] }))).toBe(false);
    expect(isEmptyProfile(matchProfile({ ...empty, preferences: { remotePreference: "any" } }))).toBe(true);
    expect(isEmptyProfile(matchProfile({ ...empty, preferences: { targetRoles: ["Platform Engineer"] } }))).toBe(false);
  });
});
