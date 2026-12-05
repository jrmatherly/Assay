import { companyDeepDiveTool } from "./company-deep-dive";
import { runTool } from "./__tests__/run-tool";

describe("companyDeepDiveTool guards (no DB / no LLM hit)", () => {
  it("requires auth", async () => {
    const r = await runTool(companyDeepDiveTool, { jobId: 1 });
    expect(r).toEqual({ researched: false, jobId: 1, error: "Not authenticated." });
  });
  it("requires a model", async () => {
    const r = await runTool(companyDeepDiveTool, { jobId: 1, userId: "u1" });
    expect(r).toEqual({ researched: false, jobId: 1, error: "No model available." });
  });
});
