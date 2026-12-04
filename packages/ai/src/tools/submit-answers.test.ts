// Submitting answers is a paid feature: hasPaidAccess (payments.ts) decides who gets past the gate.
const usersTable = { table: "users" };

let mockUserRow: { subscriptionStatus: string; isAnonymous: boolean };

jest.mock("drizzle-orm", () => ({ eq: jest.fn(), and: jest.fn() }));
jest.mock("@ever-hust/db", () => {
  const select = () => ({
    from: (table: unknown) => ({
      where: () => ({
        // The users row, then no application: a user past the gate gets "Application not found".
        limit: async () => (table === usersTable ? [mockUserRow] : []),
      }),
    }),
  });
  const client = { select };
  return {
    db: { ...client, transaction: async (fn: (tx: typeof client) => unknown) => fn(client) },
    users: usersTable,
    applications: { table: "applications" },
    agentInstances: { table: "agent_instances" },
  };
});

import { submitAnswersTool } from "./submit-answers";

const FLAG = "NEXT_PUBLIC_HUST_PAYMENTS_ENABLED";
const previous = process.env[FLAG];

async function submit(flag: string | undefined) {
  if (flag === undefined) delete process.env[FLAG];
  else process.env[FLAG] = flag;
  return (await submitAnswersTool.execute!(
    { userId: "user-jane", applicationId: 42, answers: [{ questionId: "q1", answer: "Yes" }] },
    { toolCallId: "t1", messages: [] },
  )) as { submitted: boolean; error?: string; requiresUpgrade?: boolean };
}

describe("submitAnswersTool paid access", () => {
  afterEach(() => {
    if (previous === undefined) delete process.env[FLAG];
    else process.env[FLAG] = previous;
  });

  it("payments OFF: lets a user with no subscription through", async () => {
    mockUserRow = { subscriptionStatus: "free", isAnonymous: false };
    expect(await submit(undefined)).toMatchObject({
      submitted: false,
      error: "Application not found or does not belong to this user.",
    });
  });

  it("payments ON: refuses a user with no subscription", async () => {
    mockUserRow = { subscriptionStatus: "free", isAnonymous: false };
    expect(await submit("true")).toMatchObject({ submitted: false, requiresUpgrade: true });
  });

  it("payments OFF: refuses a guest", async () => {
    mockUserRow = { subscriptionStatus: "free", isAnonymous: true };
    expect(await submit(undefined)).toMatchObject({ submitted: false, requiresUpgrade: true });
  });
});
