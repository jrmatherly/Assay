import { runEvaluateJob } from "./evaluate-job";
import { generateValidatedObject } from "../structured";
import { evaluationInputFingerprint } from "../evaluation/fingerprint";
import { LLM_KEYS } from "../evaluation/scoring";

// Rows returned by successive `db.select(...).from(...).where(...).limit(1)` calls:
// runEvaluateJob reads the job first, then the user.
const mockRows: unknown[][] = [];
const mockInserted: Record<string, unknown>[] = [];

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
      insert: () => ({
        values: (v: Record<string, unknown>) => {
          mockInserted.push(v);
          return { onConflictDoUpdate: () => Promise.resolve() };
        },
      }),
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
  title: "Field Engineer",
  companyName: "Acme",
  companyIndustry: null,
  description: "Install systems at client sites. Expect to travel 50% of the time.",
  skills: [],
  isRemote: false,
  workMode: "onsite",
  jobLevel: null,
  locationCity: "Reno",
  locationState: null,
  locationCountry: null,
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  salaryInterval: null,
  legitimacy: null,
  legitimacyReasons: null,
};

function llmAnswer(dealBreakerHits: { breaker: string; evidence: string }[]) {
  return {
    dimensions: LLM_KEYS.map((key) => ({ key, score5: 5, rationale: "Strong." })),
    blocks: {
      roleSummary: "Field install role.",
      cvMatch: { evidence: [], gaps: [] },
      levelStrategy: "Position as senior.",
      compDemand: { summary: "Unknown pay.", budgetFit: "unknown" },
      customization: "Lead with installs.",
    },
    recommendation: "Apply.",
    dealBreakerHits,
  };
}

async function run(
  preferences: Record<string, unknown>,
  answer = llmAnswer([]),
  jobOverrides: Record<string, unknown> = {},
) {
  mockRows.length = 0;
  mockInserted.length = 0;
  const user = { skills: ["Go"], cvParsedData: null, preferences };
  mockRows.push([{ ...job, ...jobOverrides }], [user]);
  (generateValidatedObject as jest.Mock).mockReset().mockResolvedValue(answer);
  const result = await runEvaluateJob({ jobId: 7, userId: "user_1", model: {} as never });
  const { prompt } = (generateValidatedObject as jest.Mock).mock.calls[0][0] as { prompt: string };
  return { result, prompt, row: mockInserted[0]!, user };
}

describe("runEvaluateJob deal-breakers", () => {
  it("lists the saved deal-breakers in the prompt and asks for verbatim quotes", async () => {
    const { prompt } = await run({ dealBreakers: ["No travel", "No night shifts"] });
    expect(prompt).toContain("## Deal-breakers\n- No travel\n- No night shifts");
    expect(prompt).toMatch(/report a hit only when the job text plainly shows it/i);
    expect(prompt).toMatch(/copied verbatim from the job text/i);
  });

  it("without saved deal-breakers only adds the line asking for an empty list", async () => {
    const { prompt } = await run({});
    expect(prompt).not.toContain("## Deal-breakers");
    expect(prompt.endsWith(
      "Finally, recommendation: a concise, honest verdict — if the fit is weak, recommend against applying and say why.\n" +
        "Return dealBreakerHits: [] (the candidate saved no deal-breakers).",
    )).toBe(true);
  });

  // The Work mode line is derived by the server, so quoting it backs no hit.
  it("persists only the hit the job text backs, caps the score and stores the input fingerprint", async () => {
    const preferences = { dealBreakers: ["No travel", "No on-site work"] };
    const { result, row, user } = await run(
      preferences,
      llmAnswer([
        { breaker: "no travel", evidence: "travel 50% of the time" },
        { breaker: "No on-site work", evidence: "Work mode: On-site" },
        { breaker: "No on-site work", evidence: 'source="job posting"' },
      ]),
    );

    const blocks = row.blocks as Record<string, unknown>;
    expect(blocks.dealBreakers).toEqual({
      hits: [{ breaker: "No travel", evidence: "travel 50% of the time" }],
      scoreBeforeCap: expect.any(Number),
    });
    const before = blocks.dealBreakers as { scoreBeforeCap: number };
    expect(before.scoreBeforeCap).toBeGreaterThanOrEqual(90);
    expect(row.band).toBe("not_recommended");
    expect(row.score).toBeLessThan(before.scoreBeforeCap);
    expect(blocks.inputFingerprint).toBe(
      evaluationInputFingerprint({ skills: user.skills, cvParsedData: user.cvParsedData, preferences }),
    );
    expect(result).toMatchObject({ evaluated: true, band: "not_recommended" });
  });

  it("logs the job id and how many hits the verifier dropped, without their quotes", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await run(
        { dealBreakers: ["No travel", "No on-site work"] },
        llmAnswer([
          { breaker: "No travel", evidence: "travel 50% of the time" },
          { breaker: "No on-site work", evidence: "Work mode: On-site" },
          { breaker: "No on-site work", evidence: "mandatory office days" },
        ]),
      );
      expect(warn).toHaveBeenCalledTimes(1);
      const logged = JSON.stringify(warn.mock.calls[0]);
      expect(logged).toContain("7");
      expect(logged).toContain("2");
      expect(logged).not.toContain("Work mode: On-site");
      expect(logged).not.toContain("mandatory office days");

      warn.mockClear();
      await run({ dealBreakers: ["No travel"] }, llmAnswer([{ breaker: "No travel", evidence: "travel 50% of the time" }]));
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps a hit quoted from description character 4,500", async () => {
    const description = `${"a".repeat(4499)} Overnight shifts are mandatory.`;
    expect(description.indexOf("Overnight")).toBe(4500);
    const { row } = await run(
      { dealBreakers: ["No night shifts"] },
      llmAnswer([{ breaker: "No night shifts", evidence: "Overnight shifts are mandatory." }]),
      { description },
    );
    expect((row.blocks as Record<string, unknown>).dealBreakers).toEqual({
      hits: [{ breaker: "No night shifts", evidence: "Overnight shifts are mandatory." }],
      scoreBeforeCap: expect.any(Number),
    });
    expect(row.band).toBe("not_recommended");
  });

  it("drops hits for a user with no saved deal-breakers", async () => {
    const { row } = await run(
      {},
      llmAnswer([{ breaker: "No travel", evidence: "travel 50% of the time" }]),
    );
    expect((row.blocks as Record<string, unknown>).dealBreakers).toBeUndefined();
    expect(row.band).not.toBe("not_recommended");
  });
});
