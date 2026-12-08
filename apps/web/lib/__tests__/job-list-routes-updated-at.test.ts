/**
 * A job card labels a job "Not seen recently" from its `updatedAt` (`computeFreshness`,
 * `apps/web/lib/freshness.ts`), and the card's field is optional, so a list that leaves it out
 * type-checks and shows every dead row as fresh. The jobs search feeds /jobs and the canvas, and
 * the favorites list feeds /favorites; both selects left `updatedAt` out.
 *
 * The db below answers a select with one stored row projected through the route's own select,
 * so a column the route does not select is absent from its response.
 */
type Column = { column: string };

/** Every table column, as the column named by the property read. */
function mockTable(): Record<string, Column> {
  return new Proxy({}, { get: (_t, column) => ({ column: String(column) }) });
}

const mockStoredRow: Record<string, unknown> = {
  id: 7,
  title: "Backend Engineer",
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  status: "favorited",
  count: 1,
};

function mockQuery(projection: Record<string, Column>) {
  const rows = [
    Object.fromEntries(
      Object.entries(projection).map(([key, col]) => [key, mockStoredRow[col.column] ?? null]),
    ),
  ];
  const query = {
    from: () => query,
    innerJoin: () => query,
    where: () => query,
    orderBy: () => query,
    limit: () => query,
    offset: () => query,
    then: (resolve: (r: unknown[]) => unknown) => resolve(rows),
  };
  return query;
}

jest.mock("@ever-hust/db", () => ({
  db: { select: (projection: Record<string, Column>) => mockQuery(projection) },
  jobs: mockTable(),
  userJobs: mockTable(),
}));
jest.mock("drizzle-orm", () => ({
  and: () => ({}),
  desc: () => ({}),
  eq: () => ({}),
  // The count select's column: `count` in the stored row.
  sql: () => ({ column: "count" }),
}));
jest.mock("../job-search-filters", () => ({
  buildJobFilterConditions: () => [],
  hiddenJobsExclusion: () => ({}),
  newestFirst: () => ({}),
}));
jest.mock("../get-session-user", () => ({
  getSessionUser: async () => null,
  requireSessionUser: async () => ({ id: "user-1" }),
}));
jest.mock("../rate-limit", () => ({ applyRateLimit: () => null }));

import { GET as searchJobs } from "../../app/api/jobs/search/route";
import { GET as listFavorites } from "../../app/api/user/favorites/list/route";

describe("job lists feeding a job card send updatedAt", () => {
  it("GET /api/jobs/search", async () => {
    const res = await searchJobs(new Request("http://localhost/api/jobs/search"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { jobs: Array<Record<string, unknown>> };
    expect(body.jobs[0]).toMatchObject({ id: 7, updatedAt: "2026-11-01T00:00:00.000Z" });
  });

  it("GET /api/user/favorites/list", async () => {
    const res = await listFavorites();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { favorites: Array<Record<string, unknown>> };
    expect(body.favorites[0]).toMatchObject({ id: 7, updatedAt: "2026-11-01T00:00:00.000Z" });
  });
});
