import { evaluationInputFingerprint } from "./fingerprint";

const base = {
  skills: ["Go", "SQL"],
  cvParsedData: { headline: "Backend engineer", skills: ["Go"] },
  preferences: {
    skills: ["Go"],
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
        skills: ["Go"],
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
