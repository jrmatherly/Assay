import { applyCopilotTool } from "./apply-copilot";
import { draftCoverLetterTool } from "./draft-cover-letter";
import { draftOutreachTool } from "./draft-outreach";
import { negotiationBriefTool } from "./negotiation-brief";
import { prepInterviewTool } from "./prep-interview";
import { generateValidatedObject } from "../structured";
import { assertNoInvented } from "../policy/assert-no-invented";

// Rows returned by successive `db.select(...).from(...).where(...).limit(1)` calls:
// each tool reads the job first, then the user.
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
    db: { select: () => query() },
    jobs: { id: {} },
    users: { id: {} },
  };
});

jest.mock("../structured", () => ({
  ...jest.requireActual("../structured"),
  generateValidatedObject: jest.fn(),
}));

jest.mock("../policy/assert-no-invented", () => ({
  assertNoInvented: jest.fn(() => ({ grounded: true, flaggedClaims: [] })),
}));

// Every prose field the five tools audit, empty: the artifact build then fails and the tool
// returns its error, which is fine here because only the model's inputs are under test.
const emptyDraft = {
  body: "",
  message: "",
  proposal: "",
  screeningQA: [],
  starStories: [],
  summary: "",
  targetRange: { basis: "" },
  leveragePoints: [],
  scripts: [],
  pitfalls: [],
};

const tools = [
  ["draft-cover-letter", draftCoverLetterTool],
  ["prep-interview", prepInterviewTool],
  ["draft-outreach", draftOutreachTool],
  ["apply-copilot", applyCopilotTool],
  ["negotiation-brief", negotiationBriefTool],
] as const;

async function run(tool: (typeof tools)[number][1], skills: string[], cvSkills: string[]) {
  mockRows.length = 0;
  mockRows.push(
    [{ title: "Engineer", companyName: "Acme", description: "", skills: [] }],
    [{ name: "Ada", headline: null, skills, cvParsedData: { skills: cvSkills }, preferences: {} }],
  );
  const generate = generateValidatedObject as jest.Mock;
  const audit = assertNoInvented as jest.Mock;
  generate.mockReset().mockResolvedValueOnce(emptyDraft);
  audit.mockClear();
  await tool.execute!(
    { jobId: 1, userId: "u1", contactType: "recruiter", model: {} } as never,
    {} as never,
  );
  return {
    prompt: generate.mock.calls[0][0].prompt as string,
    facts: audit.mock.calls[0][0].allowedFacts as string[],
  };
}

beforeAll(() => jest.spyOn(console, "error").mockImplementation(() => {}));

describe.each(tools)("%s skills wiring", (_name, tool) => {
  it("prompts with the profile's skills and grounds on the CV's too", async () => {
    const { prompt, facts } = await run(tool, ["TypeScript", "Go"], ["typescript", "Rust"]);

    expect(prompt).toContain("Candidate skills: TypeScript, Go.");
    expect(facts).toEqual(expect.arrayContaining(["TypeScript", "Go", "Rust"]));
    expect(facts).not.toContain("typescript");
  });

  it("prompts with the CV's skills, case variants collapsed, when the profile has none", async () => {
    const { prompt } = await run(tool, [], ["Rust", "rust", "Go"]);

    expect(prompt).toContain("Candidate skills: Rust, Go.");
  });
});
