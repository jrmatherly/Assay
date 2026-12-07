// The cover letter highlights the user's skills the posting lists, however either side spells them.
const usersTable = { table: "users" };

let mockUserRow: Record<string, unknown>;
let mockJobRow: Record<string, unknown>;

jest.mock("drizzle-orm", () => ({ eq: jest.fn() }));
jest.mock("@ever-hust/db", () => {
  const select = () => ({
    from: (table: unknown) => ({
      where: () => ({
        limit: async () => [table === usersTable ? mockUserRow : mockJobRow],
      }),
    }),
  });
  return { db: { select }, users: usersTable, jobs: { table: "jobs" } };
});

import { generateCoverLetterTool } from "./generate-cover-letter";
import { runTool } from "./__tests__/run-tool";

describe("generateCoverLetterTool skills", () => {
  it("matches skills across case, separators and bracketed aliases", async () => {
    mockUserRow = { name: "Jane", skills: ["Node.js", "Generative AI (GenAI)", "Rust"] };
    mockJobRow = { title: "AI Engineer", skills: ["node-js", "GenAI", "Kafka"] };
    const result = (await runTool(generateCoverLetterTool, { userId: "user-jane", jobId: 7 })) as {
      context: { matchingSkills: string[] };
    };
    expect(result.context.matchingSkills).toEqual(["Node.js", "Generative AI (GenAI)"]);
  });
});
