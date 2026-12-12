/** POST /api/inbox/sync: the on-demand sync stops its walk ON_DEMAND_BUDGET_MS after it starts. */
jest.mock("../get-session-user", () => ({
  requireSessionUser: async () => ({ id: "user-1" }),
  requireNonGuestUser: async () => ({ id: "user-1" }),
}));
jest.mock("../rate-limit", () => ({ applyRateLimit: () => null }));
jest.mock("../inbox", () => ({ loadAccount: async () => ({ id: 7, userId: "user-1" }) }));
const mockSync = jest.fn();
jest.mock("../inbox-sync", () => ({ syncAccount: (...args: unknown[]) => mockSync(...args) }));

import { POST } from "../../app/api/inbox/sync/route";
import { ON_DEMAND_BUDGET_MS } from "../inbox-limits";

describe("POST /api/inbox/sync", () => {
  afterEach(() => jest.restoreAllMocks());

  it("passes a deadline ON_DEMAND_BUDGET_MS ahead", async () => {
    const t0 = 1_800_000_000_000;
    jest.spyOn(Date, "now").mockReturnValue(t0);
    mockSync.mockResolvedValue({ fetched: 4, stored: 1 });
    const res = await POST();
    expect(res.status).toBe(200);
    expect(mockSync).toHaveBeenCalledWith("user-1", { id: 7, userId: "user-1" }, { deadline: t0 + ON_DEMAND_BUDGET_MS });
    expect(await res.json()).toEqual({ fetched: 4, stored: 1 });
  });
});
