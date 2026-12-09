/**
 * `GET /api/user/recommended-jobs` lists the signed-in user's Best for me page through
 * `selectBestForMe` (its order and filters are proven on a real Postgres in
 * `best-for-me.integration.test.ts`): it passes the page through and answers with the jobs, the
 * total and whether more remain.
 */
const mockSelect = jest.fn();
jest.mock("../best-for-me", () => ({ selectBestForMe: (...args: unknown[]) => mockSelect(...args) }));
jest.mock("../get-session-user", () => ({
  requireSessionUser: async () => ({ id: "user-1", email: "user@example.com" }),
}));
jest.mock("../rate-limit", () => ({ applyRateLimit: () => null }));

import { GET } from "../../app/api/user/recommended-jobs/route";

const get = (query: string) => GET(new Request(`http://localhost/api/user/recommended-jobs${query}`));

beforeEach(() => mockSelect.mockReset());

describe("GET /api/user/recommended-jobs", () => {
  it("answers with the page selectBestForMe returns for this user", async () => {
    const rows = [{ id: 7, title: "Go Engineer", fitScore: 90, fitBand: "worth_it", fitStale: false }];
    mockSelect.mockResolvedValue({ rows, total: 30 });

    const res = await get("?limit=25&offset=0");
    expect(res.status).toBe(200);
    expect(mockSelect).toHaveBeenCalledWith("user-1", { limit: 25, offset: 0, filters: {} });
    expect(await res.json()).toMatchObject({ jobs: rows, total: 30, limit: 25, offset: 0, hasMore: true });
  });

  it("passes the filter bar's filters, read as the search route reads them", async () => {
    mockSelect.mockResolvedValue({ rows: [], total: 0 });
    await get("?isRemote=true&keywords=go&location=Austin&jobType=fulltime&salaryMin=100000&postedWithin=7");
    expect(mockSelect).toHaveBeenCalledWith("user-1", {
      limit: 25,
      offset: 0,
      filters: {
        isRemote: true,
        keywords: "go",
        location: "Austin",
        jobType: "fulltime",
        salaryMin: 100000,
        postedWithinDays: 7,
      },
    });
  });

  it("passes Scored only", async () => {
    mockSelect.mockResolvedValue({ rows: [], total: 0 });
    await get("?scoredOnly=true");
    expect(mockSelect).toHaveBeenCalledWith("user-1", { limit: 25, offset: 0, scoredOnly: true, filters: {} });
  });

  it("answers 400 for a filter the search route would refuse", async () => {
    expect((await get("?postedWithin=5")).status).toBe(400);
    expect((await get("?scoredOnly=yes")).status).toBe(400);
    expect(mockSelect).not.toHaveBeenCalled();
  });

  it("says whether the profile is empty and automatic evaluation is on", async () => {
    mockSelect.mockResolvedValue({ rows: [], total: 0, profileEmpty: true, autoEvaluate: false });
    expect(await (await get("")).json()).toMatchObject({ profileEmpty: true, autoEvaluate: false });
  });

  it("says no more remain on the last page", async () => {
    mockSelect.mockResolvedValue({ rows: [{ id: 1 }], total: 26 });
    expect(await (await get("?limit=25&offset=25")).json()).toMatchObject({ hasMore: false });
  });

  it("answers 500 when the query fails", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    mockSelect.mockRejectedValue(new Error("db down"));
    expect((await get("")).status).toBe(500);
  });
});
