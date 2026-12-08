/**
 * The evaluation prompt claims only the skills the user has (`users.skills` and the CV's). Skills
 * they want to use (`preferences.targetSkills`) go on their own line as interest, so the model
 * never counts one as experience.
 */
import { runEvaluateJob } from "./evaluate-job";
import { generateValidatedObject } from "../structured";
import { LLM_KEYS } from "../evaluation/scoring";

const mockRows: unknown[][] = [];

jest.mock("@ever-hust/db", () => {
  const query = () => {
    const q: Record<string, unknown> = {};
    q.from = () => q;
    q.where = () => q;
    q.limit = () => Promise.resolve(mockRows.shift() ?? []);
    return q;
  };
  return {
    db: {
      select: () => query(),
      insert: () => ({ values: () => ({ onConflictDoUpdate: () => Promise.resolve() }) }),
    },
    jobs: { id: {} },
    users: { id: {} },
    evaluations: { userId: {}, jobId: {} },
  };
});

jest.mock("../structured", () => ({
  ...jest.requireActual("../structured"),
  generateValidatedObject: jest.fn(),
}));

const job = {
  id: 7,
  title: "Backend Engineer",
  companyName: "Acme",
  companyIndustry: null,
  description: "Build services in Go.",
  skills: ["Go"],
  isRemote: true,
  jobLevel: null,
  locationCity: null,
  locationState: null,
  locationCountry: null,
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  salaryInterval: null,
  legitimacy: null,
  legitimacyReasons: null,
};

const answer = {
  dimensions: LLM_KEYS.map((key) => ({ key, score5: 4, rationale: "Fine." })),
  blocks: {
    roleSummary: "Backend role.",
    cvMatch: { evidence: [], gaps: [] },
    levelStrategy: "Senior.",
    compDemand: { summary: "Unknown pay.", budgetFit: "unknown" },
    customization: "Lead with Go.",
  },
  recommendation: "Apply.",
  dealBreakerHits: [],
};

async function promptFor(
  user: { skills: unknown; cvParsedData: unknown; preferences: unknown; headline?: unknown },
  jobOverrides: Record<string, unknown> = {},
) {
  mockRows.length = 0;
  mockRows.push([{ ...job, ...jobOverrides }], [user]);
  (generateValidatedObject as jest.Mock).mockReset().mockResolvedValue(answer);
  await runEvaluateJob({ jobId: 7, userId: "user_1", model: {} as never });
  return ((generateValidatedObject as jest.Mock).mock.calls[0][0] as { prompt: string }).prompt;
}

describe("runEvaluateJob skills in the prompt", () => {
  it("claims the profile and CV skills, not the skills the user wants to use", async () => {
    const prompt = await promptFor({
      skills: ["Go", "SQL"],
      cvParsedData: { skills: ["go", "Kafka"] },
      preferences: { targetSkills: ["Rust"] },
    });
    expect(prompt).toContain("Skills: Go, SQL, Kafka\n");
    expect(prompt).toContain("Skills they want to use (interest, not experience): Rust\n");
  });

  // Factor names come from the shared registry; a rename there must not move scores.
  it("keeps the dimension definitions word for word", async () => {
    const prompt = await promptFor({ skills: [], cvParsedData: null, preferences: {} });
    expect(prompt).toContain(
      [
        "- north_star: alignment to the candidate's target roles (or, with none, their headline).",
        "- cv_match: how well the CV evidence meets the JD (anchor on the overlap baseline above when there is one; otherwise judge from the description).",
        "- growth: trajectory / path to the next level.",
        "- reputation: employer reputation / absence of red flags.",
        "- tech: stack modernity / relevance to the candidate.",
        "- speed: likely time-to-offer.",
        "- culture: builder vs bureaucratic signals.",
        "",
        "Then write the blocks:",
      ].join("\n"),
    );
  });

  it("lists the target roles, or a dash with none", async () => {
    const withRoles = await promptFor({
      skills: [],
      cvParsedData: null,
      preferences: { targetRoles: ["Staff Platform Engineer", "Principal Engineer"] },
    });
    expect(withRoles).toContain("Target roles: Staff Platform Engineer, Principal Engineer\n");
    expect(await promptFor({ skills: [], cvParsedData: null, preferences: {} })).toContain("Target roles: —\n");
  });

  it("reads the Profile headline first, then the CV's, never the role level", async () => {
    const both = await promptFor({
      skills: [],
      cvParsedData: { headline: "Backend engineer" },
      preferences: {},
      headline: "Staff Platform Engineer",
    });
    expect(both).toContain("Headline: Staff Platform Engineer\n");
    const cvOnly = await promptFor({ skills: [], cvParsedData: { headline: "Backend engineer" }, preferences: {}, headline: null });
    expect(cvOnly).toContain("Headline: Backend engineer\n");
    const neither = await promptFor({
      skills: [],
      cvParsedData: null,
      preferences: { roleLevel: ["manager", "lead", "senior"] },
      headline: "  ",
    });
    expect(neither).toContain("Headline: —\n");
  });

  it("states the job's work mode, and Not stated for a row the backfill has not reached", async () => {
    const user = { skills: [], cvParsedData: null, preferences: { remotePreference: "remote" } };
    const hybrid = await promptFor(user, { workMode: "hybrid", isRemote: false });
    expect(hybrid).toContain("Location: — · Work mode: Hybrid\n");
    expect(hybrid).toContain("Remote dimension: 3/5");
    const unreached = await promptFor(user, { workMode: null, isRemote: false });
    expect(unreached).toContain("Location: — · Work mode: Not stated\n");
    expect(unreached).not.toContain("Remote: ");
  });

  it("never anchors on 0% when the posting lists no skills", async () => {
    const prompt = await promptFor(
      { skills: ["Terraform", "Go", "Kubernetes"], cvParsedData: { skills: ["Rust"] }, preferences: {} },
      { skills: [], description: "Run Kubernetes clusters with Terraform. Go to market fast." },
    );
    expect(prompt).toContain(
      "CV skill-overlap baseline: none — the posting lists no skills. Candidate skills the title or description mentions: Terraform, Kubernetes. Judge cv_match from the description.\n",
    );
    expect(prompt).not.toContain("baseline: 0%");
  });

  it("finds a skill mentioned past the description slice the prompt shows", async () => {
    const description = `${"a".repeat(6999)} zqxmarker ${"b".repeat(1989)} Kubernetes`;
    expect(description.indexOf("zqxmarker")).toBe(7000);
    expect(description.indexOf("Kubernetes")).toBe(9000);
    const prompt = await promptFor({ skills: ["Kubernetes"], cvParsedData: null, preferences: {} }, { skills: [], description });
    expect(prompt).toContain("Candidate skills the title or description mentions: Kubernetes. Judge cv_match");
    expect(prompt).not.toContain("zqxmarker");
  });

  it("shows the model the first 6,000 description characters", async () => {
    const description = `${"a".repeat(5899)} zqxkept ${"b".repeat(191)} zqxcut`;
    expect(description.indexOf("zqxkept")).toBe(5900);
    expect(description.indexOf("zqxcut")).toBe(6100);
    const prompt = await promptFor({ skills: [], cvParsedData: null, preferences: {} }, { description });
    expect(prompt).toContain("zqxkept");
    expect(prompt).not.toContain("zqxcut");
  });

  it("says none when the description mentions no candidate skill", async () => {
    const prompt = await promptFor({ skills: ["Rust"], cvParsedData: null, preferences: {} }, { skills: [] });
    expect(prompt).toContain("Candidate skills the title or description mentions: none. Judge cv_match");
  });

  it("keeps the percentage line when the posting lists skills", async () => {
    const prompt = await promptFor({ skills: ["go"], cvParsedData: null, preferences: {} });
    expect(prompt).toContain("CV skill-overlap baseline: 100% — matched: Go; missing: none\n");
  });

  it("shows a dash when no skills to use are saved", async () => {
    const prompt = await promptFor({ skills: ["Go"], cvParsedData: null, preferences: {} });
    expect(prompt).toContain("Skills: Go\n");
    expect(prompt).toContain("Skills they want to use (interest, not experience): —\n");
  });
});
