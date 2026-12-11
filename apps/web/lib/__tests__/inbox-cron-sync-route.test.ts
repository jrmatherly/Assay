/**
 * POST /api/inbox/cron-sync: the mailbox that waited longest goes first, each account gets its
 * own deadline, and the run starts no account after its budget.
 */
const mockOrderBy = jest.fn();
let mockAccounts: { id: number; userId: string }[] = [];
jest.mock("@ever-hust/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: (...args: unknown[]) => {
            mockOrderBy(...args);
            return { limit: async () => mockAccounts };
          },
        }),
      }),
    }),
  },
  emailAccounts: { status: "status", updatedAt: "updatedAt" },
}));
jest.mock("drizzle-orm", () => ({
  eq: (col: unknown, v: unknown) => ({ eq: [col, v] }),
  asc: (col: unknown) => ({ asc: col }),
}));
jest.mock("../cron-auth", () => ({ verifyCronRequest: () => null }));
const mockSync = jest.fn();
jest.mock("../inbox-sync", () => ({ syncAccount: (...args: unknown[]) => mockSync(...args) }));

import { POST } from "../../app/api/inbox/cron-sync/route";
import { CRON_ACCOUNT_BUDGET_MS, CRON_RUN_BUDGET_MS } from "../inbox-limits";

const T0 = 1_800_000_000_000;
let now = T0;

async function run() {
  const res = await POST(new Request("http://localhost/api/inbox/cron-sync", { method: "POST" }));
  return { status: res.status, body: (await res.json()) as Record<string, number> };
}

describe("POST /api/inbox/cron-sync", () => {
  beforeEach(() => {
    now = T0;
    jest.spyOn(Date, "now").mockImplementation(() => now);
    mockOrderBy.mockReset();
    mockSync.mockReset().mockResolvedValue({ fetched: 1, stored: 1 });
    mockAccounts = [1, 2, 3].map((id) => ({ id, userId: `user-${id}` }));
  });
  afterEach(() => jest.restoreAllMocks());

  it("orders by updatedAt ascending, oldest attempt first", async () => {
    await run();
    expect(mockOrderBy).toHaveBeenCalledWith({ asc: "updatedAt" });
  });

  it("passes each account a deadline CRON_ACCOUNT_BUDGET_MS ahead", async () => {
    mockSync.mockImplementation(async () => {
      now += 10_000;
      return { fetched: 1, stored: 0 };
    });
    await run();
    expect(mockSync.mock.calls.map((c) => c[2])).toEqual([
      { deadline: T0 + CRON_ACCOUNT_BUDGET_MS },
      { deadline: T0 + 10_000 + CRON_ACCOUNT_BUDGET_MS },
      { deadline: T0 + 20_000 + CRON_ACCOUNT_BUDGET_MS },
    ]);
  });

  it("starts no account after CRON_RUN_BUDGET_MS and counts the rest as skipped", async () => {
    mockAccounts = [1, 2, 3, 4].map((id) => ({ id, userId: `user-${id}` }));
    // The second account runs until the budget is spent.
    mockSync.mockImplementation(async () => {
      now += CRON_RUN_BUDGET_MS / 2;
      return { fetched: 2, stored: 1 };
    });
    const { status, body } = await run();
    expect(status).toBe(200);
    expect(mockSync).toHaveBeenCalledTimes(2);
    expect(body).toEqual({ accounts: 4, synced: 2, stored: 2, failed: 0, skipped: 2 });
  });

  it("counts a config failure as failed and still runs the next", async () => {
    mockSync
      .mockResolvedValueOnce({ fetched: 0, stored: 0, error: "Error" })
      .mockResolvedValue({ fetched: 1, stored: 1 });
    const { status, body } = await run();
    expect(status).toBe(200);
    expect(mockSync).toHaveBeenCalledTimes(3);
    expect(body).toMatchObject({ synced: 2, failed: 1 });
  });

  it("counts a timed-out account as failed and still runs the next", async () => {
    mockSync
      .mockResolvedValueOnce({ fetched: 0, stored: 0, error: "ETIMEDOUT" })
      .mockResolvedValue({ fetched: 3, stored: 2 });
    const { body } = await run();
    expect(mockSync).toHaveBeenCalledTimes(3);
    expect(body).toEqual({ accounts: 3, synced: 2, stored: 4, failed: 1, skipped: 0 });
  });
});
