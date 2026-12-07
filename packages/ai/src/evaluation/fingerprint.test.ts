import { evaluationInputFingerprint } from "./fingerprint";

const base = {
  skills: ["Go", "SQL"],
  cvParsedData: { headline: "Backend engineer", skills: ["Go"] },
  preferences: {
    targetSkills: ["Go"],
    salaryMin: 150000,
    remotePreference: "remote",
    evaluationWeights: { comp: 20 },
    dealBreakers: ["No travel"],
    aiModel: "sonnet",
    apiKeys: { anthropic: "enc:abc" },
  },
};

describe("evaluationInputFingerprint", () => {
  it("is a sha256 hex digest", () => {
    expect(evaluationInputFingerprint(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("does not depend on key order", () => {
    const reordered = {
      preferences: {
        apiKeys: { anthropic: "enc:abc" },
        dealBreakers: ["No travel"],
        evaluationWeights: { comp: 20 },
        remotePreference: "remote",
        salaryMin: 150000,
        targetSkills: ["Go"],
        aiModel: "sonnet",
      },
      cvParsedData: { skills: ["Go"], headline: "Backend engineer" },
      skills: ["Go", "SQL"],
    };
    expect(evaluationInputFingerprint(reordered)).toBe(evaluationInputFingerprint(base));
  });

  it.each([
    ["a deal-breaker", { ...base, preferences: { ...base.preferences, dealBreakers: ["No travel", "No nights"] } }],
    ["the CV", { ...base, cvParsedData: { ...base.cvParsedData, headline: "Staff engineer" } }],
    ["a weight", { ...base, preferences: { ...base.preferences, evaluationWeights: { comp: 40 } } }],
    ["the profile skills", { ...base, skills: ["Go"] }],
    ["the skills to use", { ...base, preferences: { ...base.preferences, targetSkills: ["Rust"] } }],
    ["the target roles", { ...base, preferences: { ...base.preferences, targetRoles: ["Staff Engineer"] } }],
  ])("changes when %s changes", (_label, changed) => {
    expect(evaluationInputFingerprint(changed)).not.toBe(evaluationInputFingerprint(base));
  });

  it.each([
    ["the AI model", { ...base, preferences: { ...base.preferences, aiModel: "opus" } }],
    ["the API keys", { ...base, preferences: { ...base.preferences, apiKeys: { anthropic: "enc:xyz" } } }],
  ])("stays the same when %s changes", (_label, changed) => {
    expect(evaluationInputFingerprint(changed)).toBe(evaluationInputFingerprint(base));
  });
});

describe("evaluationInputFingerprint across the skills split", () => {
  // Pinned before targetSkills existed: users with neither key keep their fingerprint, so the
  // split marks none of their scores "Scored before your profile changed".
  it("keeps the fingerprint of a user with no saved skills preference", () => {
    const user = { skills: ["Go"], cvParsedData: null, preferences: { salaryMin: 100000, dealBreakers: ["No travel"] } };
    expect(evaluationInputFingerprint(user)).toBe("9c0fc0ca51beaf4641f134a18cdfd66f4906b9d55a76e488dc46c327c9c43a11");
  });

  it("keeps the fingerprint when the chat stores an empty target roles list", () => {
    const user = { skills: ["Go"], cvParsedData: null, preferences: { salaryMin: 100000, dealBreakers: ["No travel"], targetRoles: [] } };
    expect(evaluationInputFingerprint(user)).toBe("9c0fc0ca51beaf4641f134a18cdfd66f4906b9d55a76e488dc46c327c9c43a11");
  });

  it.each([
    ["absent", undefined],
    ["null", null],
    ["blank", "  "],
  ])("keeps the fingerprint when the Profile headline is %s", (_label, headline) => {
    const user = { skills: ["Go"], cvParsedData: null, preferences: { salaryMin: 100000, dealBreakers: ["No travel"] }, headline };
    expect(evaluationInputFingerprint(user)).toBe("9c0fc0ca51beaf4641f134a18cdfd66f4906b9d55a76e488dc46c327c9c43a11");
  });

  it("changes when a Profile headline is set or edited", () => {
    const user = { skills: ["Go"], cvParsedData: null, preferences: { salaryMin: 100000, dealBreakers: ["No travel"] } };
    const set = evaluationInputFingerprint({ ...user, headline: "Staff Engineer" });
    expect(set).not.toBe("9c0fc0ca51beaf4641f134a18cdfd66f4906b9d55a76e488dc46c327c9c43a11");
    expect(evaluationInputFingerprint({ ...user, headline: "Principal Engineer" })).not.toBe(set);
    expect(evaluationInputFingerprint({ ...user, headline: " Staff Engineer  " })).toBe(set);
  });

  it("keeps the fingerprint when preferences.skills moves to targetSkills", () => {
    const moved = { skills: ["Go"], cvParsedData: null, preferences: { targetSkills: ["Rust"], salaryMin: 100000 } };
    expect(evaluationInputFingerprint(moved)).toBe("61714d28170bcb2cdafc1681f718406a219223f6579fb82afcc7904e6a5f87ec");
  });
});
