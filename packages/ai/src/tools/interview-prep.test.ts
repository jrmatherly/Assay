// Interview prep is a paid feature: hasPaidAccess (payments.ts) decides who gets past the gate.
const usersTable = { table: "users" };

let mockUserRow: { subscriptionStatus: string; isAnonymous: boolean };

jest.mock("drizzle-orm", () => ({ eq: jest.fn() }));
jest.mock("@ever-hust/db", () => {
  const select = () => ({
    from: (table: unknown) => ({
      where: () => ({
        // The users row, then no job: a user past the gate gets "Job not found".
        limit: async () => (table === usersTable ? [mockUserRow] : []),
      }),
    }),
  });
  return { db: { select }, users: usersTable, jobs: { table: "jobs" } };
});

import { interviewPrepTool } from "./interview-prep";

const FLAG = "NEXT_PUBLIC_HUST_PAYMENTS_ENABLED";
const previous = process.env[FLAG];

async function prepare(flag: string | undefined) {
  if (flag === undefined) delete process.env[FLAG];
  else process.env[FLAG] = flag;
  return (await interviewPrepTool.execute!(
    { userId: "user-jane", jobId: 7, focusArea: "general" },
    { toolCallId: "t1", messages: [] },
  )) as { prepared: boolean; error?: string; requiresUpgrade?: boolean };
}

describe("interviewPrepTool paid access", () => {
  afterEach(() => {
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
});
