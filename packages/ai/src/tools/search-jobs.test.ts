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
  return {
    ...schema,
    ...jest.requireActual("@ever-hust/db/skill-sql"),
    escapeIlike: (s: string) => s,
    db: { select: () => ({ from: chain }) },
  };
});

import { searchJobsTool } from "./search-jobs";
import { runTool } from "./__tests__/run-tool";
import { zodInput } from "./__tests__/zod-input";

async function whereFor(input: { workModes?: ("remote" | "hybrid")[]; isRemote?: boolean; skills?: string[] }) {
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

describe("searchJobs skills", () => {
  it("finds a skill the job lists or its text mentions, across case and separators", async () => {
    const { sql, params } = await whereFor({ skills: ["Node.js", "Vendor Risk Management"] });
    expect(sql).toContain('"job_search_terms"."skill_keys" @>');
    expect(sql).toContain('"job_search_terms"."terms" @>');
    expect(params).toEqual(
      expect.arrayContaining(["node js", ["node js"], "vendor risk management", ["vendor risk", "risk management"], ["Node.js", "Vendor Risk Management"]]),
    );
    expect(sql).not.toContain('"jobs"."skills"::jsonb @>');
    // Jobs without a side row are found first, and only those that list skills are checked:
    // with half the side rows missing, checking all 48,000 took 44-51 ms against 31-33.
    expect(sql).toMatch(/from missing join "jobs" j on j\.id = missing\.id\s+where jsonb_array_length\(/);
  });

  it("matches a skill under three letters only where the job lists it", async () => {
    const { sql, params } = await whereFor({ skills: ["Go"] });
    expect(sql).toContain('"job_search_terms"."skill_keys" @>');
    expect(sql).not.toContain('"job_search_terms"."terms"');
    expect(params).toEqual(["go", ["Go"]]);
  });

  it("also matches a skill's bracketed alias in the text", async () => {
    const { params } = await whereFor({ skills: ["Generative AI (GenAI)"] });
    expect(params).toEqual(expect.arrayContaining([["generative ai"], ["genai"]]));
  });

  it("ignores a skill with no letters or digits", async () => {
    const { sql } = await whereFor({ skills: ["--", "Python"] });
    expect(sql.match(/"job_search_terms"."skill_keys" @>/g)).toHaveLength(1);
    expect(mockWheres[0]).toBeDefined();
  });

  it("tells the model to search short skills by keyword", () => {
    const schema = zodInput(searchJobsTool) as unknown as { shape: { skills: { description?: string } } };
    const description = schema.shape.skills.description;
    expect(description).toContain("list or mention");
    expect(description).toContain("keywords");
  });
});
