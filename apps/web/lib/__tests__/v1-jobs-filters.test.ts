/**
 * The public v1 jobs API adds `workMode` beside `isRemote` and keeps the meaning of both
 * `isRemote` and the `remote=true` filter, which still reads `is_remote`. `skills=` keeps its
 * meaning (the job lists the skill) but ignores case and separators, and takes synonyms.
 */
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import type { NextRequest } from "next/server";

let mockRows: Record<string, unknown>[] = [];
const mockWheres: (SQL | undefined)[] = [];

jest.mock("@ever-hust/db", () => {
  const schema = jest.requireActual("@ever-hust/db/schema");
  const chain = (rows: () => unknown[]) => {
    const q: Record<string, unknown> = {};
    for (const m of ["orderBy", "limit", "offset"]) q[m] = () => q;
    q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(rows()).then(resolve, reject);
    return q;
  };
  return {
    ...schema,
    ...jest.requireActual("@ever-hust/db/skill-sql"),
    escapeIlike: (s: string) => s,
    db: {
      select: (fields: Record<string, unknown>) => ({
        from: () => {
          const isCount = "count" in fields;
          const q = chain(() => (isCount ? [{ count: mockRows.length }] : mockRows));
          q.where = (w: SQL | undefined) => {
            mockWheres.push(w);
            return q;
          };
          return q;
        },
      }),
    },
  };
});
jest.mock("../api-key-auth", () => ({
  validateApiKey: async () => ({ keyId: "k1", rateLimit: 1000, scopes: ["read"] }),
}));
jest.mock("../get-session-user", () => ({ getSessionUser: async () => null }));
jest.mock("../rate-limit", () => ({
  checkApiRateLimit: () => ({ allowed: true, remaining: 999, resetAt: Date.now() + 1000 }),
}));

import { GET as listJobs } from "../../app/api/v1/jobs/route";
import { GET as getJob } from "../../app/api/v1/jobs/[jobId]/route";

const request = (url: string) => {
  const u = new URL(url);
  return Object.assign(new Request(u), { nextUrl: u }) as unknown as NextRequest;
};
const row = (extra: Record<string, unknown>) => ({ id: 1, title: "Engineer", salaryMin: null, salaryMax: null, ...extra });

beforeEach(() => {
  mockRows = [];
  mockWheres.length = 0;
});

describe("GET /api/v1/jobs work mode", () => {
  it("returns workMode beside isRemote, reading is_remote for a row the backfill has not reached", async () => {
    mockRows = [
      row({ id: 1, workMode: "hybrid", isRemote: false }),
      row({ id: 2, workMode: null, isRemote: true }),
      row({ id: 3, workMode: null, isRemote: false }),
    ];
    const res = await listJobs(request("http://localhost/api/v1/jobs"));
    expect(res.status).toBe(200);
    const body = await res.json();
    const jobs = (body.data?.jobs ?? body.jobs) as { workMode: string; isRemote: boolean }[];
    expect(jobs.map((j) => [j.workMode, j.isRemote])).toEqual([
      ["hybrid", false],
      ["remote", true],
      ["unknown", false],
    ]);
  });

  it("still filters remote=true on is_remote", async () => {
    await listJobs(request("http://localhost/api/v1/jobs?remote=true"));
    const { sql, params } = new PgDialect().sqlToQuery(mockWheres[0]!);
    expect(sql).toContain('"jobs"."is_remote" = $1');
    expect(sql).not.toContain("work_mode");
    expect(params).toEqual([true]);
  });
});

describe("GET /api/v1/jobs skills", () => {
  it("matches a listed skill or synonym by its normalised key in one probe, with the typed names for jobs without search terms", async () => {
    await listJobs(request("http://localhost/api/v1/jobs?skills=Node.js,%20Python"));
    const { sql, params } = new PgDialect().sqlToQuery(mockWheres[0]!);
    expect(sql).toContain('"job_search_terms"."skill_keys" && $1::text[]');
    expect(params).toEqual([["node js", "node", "nodejs", "python"], ["Node.js", "Node", "NodeJS", "Python"]]);
    expect(sql).not.toContain('"jobs"."skills"::jsonb @>');
    // Listed only: the public filter never matches the posting's text.
    expect(sql).not.toContain('"job_search_terms"."terms"');
  });
});

describe("GET /api/v1/jobs skills with no letters", () => {
  it("adds no skills filter for a skill made only of punctuation", async () => {
    await listJobs(request("http://localhost/api/v1/jobs?skills=--"));
    expect(mockWheres[0]).toBeUndefined();
  });
});

describe("GET /api/v1/jobs/:jobId work mode", () => {
  it("returns workMode, from is_remote for a row the backfill has not reached", async () => {
    mockRows = [row({ id: 7, workMode: null, isRemote: true })];
    const res = await getJob(request("http://localhost/api/v1/jobs/7"), { params: Promise.resolve({ jobId: "7" }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect((body.data?.job ?? body.job).workMode).toBe("remote");
  });
});
