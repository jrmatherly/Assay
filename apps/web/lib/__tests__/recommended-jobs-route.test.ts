/**
 * `GET /api/user/recommended-jobs` returns each job's stored fit and whether that score is stale:
 * `fitStale` is true when the evaluation's stored input fingerprint differs from the user's current
 * one or is missing (saved before fingerprints and deal-breakers), false when they match, and null
 * for a job with no evaluation. The user's inputs are read once per request, never per row.
 */

let mockJobRows: Record<string, unknown>[] = [];
let mockUserRows: Record<string, unknown>[] = [];
let mockUserReads = 0;

jest.mock("@ever-hust/db", () => {
  // Every chain method returns the same thenable, which resolves to the rows for that select.
  const query = (fields: Record<string, unknown>) => {
    const rows = () => {
      if ("count" in fields) return [{ count: mockJobRows.length }];
      if ("cvParsedData" in fields) {
        mockUserReads += 1;
        return mockUserRows;
      }
      return mockJobRows;
    };
    const q: Record<string, unknown> = {};
    for (const m of ["from", "leftJoin", "where", "orderBy", "limit", "offset"]) q[m] = () => q;
    q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve().then(rows).then(resolve, reject);
    return q;
  };
  return {
    db: { select: (fields: Record<string, unknown>) => query(fields) },
    evaluations: {},
    jobs: {},
    users: {},
  };
});
jest.mock("drizzle-orm", () => {
  const sql = () => ({});
  return { eq: () => ({}), and: () => ({}), desc: () => ({}), sql };
});
jest.mock("@ever-hust/ai", () => jest.requireActual("@ever-hust/ai/evaluation/fingerprint"));
jest.mock("../get-session-user", () => ({
  requireSessionUser: async () => ({ id: "user-1", email: "user@example.com" }),
}));
jest.mock("../rate-limit", () => ({ applyRateLimit: () => null }));

import { evaluationInputFingerprint } from "@ever-hust/ai";
import { GET } from "../../app/api/user/recommended-jobs/route";

const user = {
  skills: ["Go"],
  cvParsedData: { headline: "Backend engineer" },
  preferences: { dealBreakers: ["No travel"] },
};
const current = evaluationInputFingerprint(user);
const changed = evaluationInputFingerprint({ ...user, preferences: { dealBreakers: [] } });

function job(id: number, fit: { score: number; fingerprint: string | null } | null) {
  return {
    id,
    title: `Job ${id}`,
    fitScore: fit?.score ?? null,
    fitBand: fit ? "worth_it" : null,
    fitFingerprint: fit?.fingerprint ?? null,
  };
}

async function load() {
  const res = await GET(new Request("http://localhost/api/user/recommended-jobs?limit=25"));
  expect(res.status).toBe(200);
  return (await res.json()) as { jobs: Array<Record<string, unknown>> };
}

beforeEach(() => {
  mockUserReads = 0;
  mockUserRows = [user];
});

describe("GET /api/user/recommended-jobs fitStale", () => {
  it("marks each job by its stored fingerprint against the user's current one", async () => {
    mockJobRows = [
      job(1, { score: 90, fingerprint: current }),
      job(2, { score: 80, fingerprint: changed }),
      job(3, { score: 70, fingerprint: null }),
      job(4, null),
    ];
    const { jobs } = await load();
    expect(jobs.map((j) => [j.id, j.fitStale])).toEqual([
      [1, false],
      [2, true],
      [3, true],
      [4, null],
    ]);
    expect(jobs[0]).toMatchObject({ fitScore: 90, fitBand: "worth_it" });
    expect(jobs[0]).not.toHaveProperty("fitFingerprint");
  });

  it("reads the user's inputs once per request", async () => {
    mockJobRows = [job(1, { score: 90, fingerprint: current }), job(2, { score: 80, fingerprint: changed })];
    await load();
    expect(mockUserReads).toBe(1);
  });
});
