import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { funnelAnalyticsTool } from "./funnel-analytics";
import { runTool } from "./__tests__/run-tool";

const mockSelected: Record<string, unknown>[] = [];

jest.mock("@ever-hust/db", () => {
  const actual = jest.requireActual("@ever-hust/db");
  const q: Record<string, unknown> = {};
  q.from = () => q;
  q.leftJoin = () => q;
  q.where = () => q;
  q.limit = () => Promise.resolve([]);
  return {
    ...actual,
    db: {
      select: (fields: Record<string, unknown>) => {
        mockSelected.push(fields);
        return q;
      },
    },
  };
});

describe("funnelAnalyticsTool", () => {
  it("returns not-authenticated when userId is missing (no DB hit)", async () => {
    const result = await runTool(funnelAnalyticsTool, {});
    expect(result).toEqual({ error: "Not authenticated.", total: 0 });
  });

  // A deal-breaker caps `score`; the funnel compares fit with outcome, so it reads the score
  // the job had before the cap.
  it("reads the fit score from before any deal-breaker cap", async () => {
    mockSelected.length = 0;
    await runTool(funnelAnalyticsTool, { userId: "u1" });
    const score = new PgDialect().sqlToQuery(mockSelected[0]!.score as SQL).sql;
    expect(score).toBe(
      `coalesce(("evaluations"."blocks"->'dealBreakers'->>'scoreBeforeCap')::int, "evaluations"."score")`,
    );
  });
});
