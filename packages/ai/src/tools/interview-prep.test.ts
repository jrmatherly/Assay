// Interview prep is a paid feature: hasPaidAccess (payments.ts) decides who gets past the gate.
const usersTable = { table: "users" };

let mockUserRow: { subscriptionStatus: string; isAnonymous: boolean; skills?: string[] };
let mockJobRow: Record<string, unknown> | undefined;

jest.mock("drizzle-orm", () => ({ eq: jest.fn() }));
jest.mock("@ever-hust/db", () => {
  const select = () => ({
    from: (table: unknown) => ({
      where: () => ({
        // The users row, then no job: a user past the gate gets "Job not found".
        limit: async () => (table === usersTable ? [mockUserRow] : mockJobRow ? [mockJobRow] : []),
      }),
    }),
  });
  return { db: { select }, users: usersTable, jobs: { table: "jobs" } };
});

import { interviewPrepTool } from "./interview-prep";
import { runTool } from "./__tests__/run-tool";

const FLAG = "NEXT_PUBLIC_HUST_PAYMENTS_ENABLED";
const previous = process.env[FLAG];

async function prepare(flag: string | undefined) {
  if (flag === undefined) delete process.env[FLAG];
  else process.env[FLAG] = flag;
  return (await runTool(interviewPrepTool, { userId: "user-jane", jobId: 7, focusArea: "general" })) as { prepared: boolean; error?: string; requiresUpgrade?: boolean };
}

describe("interviewPrepTool paid access", () => {
  afterEach(() => {
    mockJobRow = undefined;
    if (previous === undefined) delete process.env[FLAG];
    else process.env[FLAG] = previous;
  });

  it("payments OFF: lets a user with no subscription through", async () => {
    mockUserRow = { subscriptionStatus: "free", isAnonymous: false };
    expect(await prepare(undefined)).toEqual({ prepared: false, error: "Job not found" });
  });

  it("payments ON: refuses a user with no subscription", async () => {
    mockUserRow = { subscriptionStatus: "free", isAnonymous: false };
    expect(await prepare("true")).toMatchObject({ prepared: false, requiresUpgrade: true });
  });

  it("payments OFF: refuses a guest", async () => {
    mockUserRow = { subscriptionStatus: "free", isAnonymous: true };
    expect(await prepare(undefined)).toMatchObject({ prepared: false, requiresUpgrade: true });
  });

  it("matches skills across case and separators", async () => {
    delete process.env[FLAG];
    mockUserRow = { subscriptionStatus: "free", isAnonymous: false, skills: ["Node.js", "Rust"] };
    mockJobRow = { title: "Backend Engineer", skills: ["node-js", "Kafka"] };
    const result = (await runTool(interviewPrepTool, { userId: "user-jane", jobId: 7, focusArea: "general" })) as {
      context: { matchingSkills: string[]; missingSkills: string[] };
    };
    expect(result.context.matchingSkills).toEqual(["Node.js"]);
    expect(result.context.missingSkills).toEqual(["Kafka"]);
  });
});
