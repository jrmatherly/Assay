/** The SQL searchJobs builds for its work-mode filters. */
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

const mockWheres: (SQL | undefined)[] = [];

jest.mock("@ever-hust/db", () => {
  const schema = jest.requireActual("@ever-hust/db/schema");
  const chain = () => {
    const q: Record<string, unknown> = {};
    for (const m of ["orderBy", "limit", "offset"]) q[m] = () => q;
    q.where = (w: SQL | undefined) => {
      mockWheres.push(w);
      return q;
    };
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve([]).then(resolve);
    return q;
  };
  return { ...schema, escapeIlike: (s: string) => s, db: { select: () => ({ from: chain }) } };
});

import { searchJobsTool } from "./search-jobs";
import { runTool } from "./__tests__/run-tool";

async function whereFor(input: { workModes?: ("remote" | "hybrid")[]; isRemote?: boolean }) {
  mockWheres.length = 0;
  await runTool(searchJobsTool, { limit: 25, offset: 0, ...input });
  return new PgDialect().sqlToQuery(mockWheres[0]!);
}

describe("searchJobs work-mode filters", () => {
  it("filters workModes on the work mode, reading is_remote for a row the backfill has not reached", async () => {
    const { sql, params } = await whereFor({ workModes: ["remote", "hybrid"] });
    expect(sql).toContain(
      `coalesce("jobs"."work_mode", case when "jobs"."is_remote" then 'remote' else 'unknown' end) in ($1, $2)`,
    );
    expect(params).toEqual(["remote", "hybrid"]);
  });

  it("lets workModes win over isRemote", async () => {
    const { sql } = await whereFor({ workModes: ["remote", "hybrid"], isRemote: true });
    expect(sql).not.toContain('"jobs"."is_remote" = ');
  });

  it("keeps isRemote on is_remote", async () => {
    const { sql, params } = await whereFor({ isRemote: true });
    expect(sql).toContain('"jobs"."is_remote" = $1');
    expect(params).toEqual([true]);
  });
});
