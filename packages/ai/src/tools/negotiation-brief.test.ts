import { negotiationBriefTool } from "./negotiation-brief";
import { runTool } from "./__tests__/run-tool";

describe("negotiationBriefTool guards (no DB / no LLM hit)", () => {
  it("requires auth", async () => {
    const r = await runTool(negotiationBriefTool, { jobId: 1 });
    expect(r).toEqual({ briefed: false, jobId: 1, error: "Not authenticated." });
  });
  it("requires a model", async () => {
    const r = await runTool(negotiationBriefTool, { jobId: 1, userId: "u1" });
    expect(r).toEqual({ briefed: false, jobId: 1, error: "No model available." });
  });
});
