import { applyCopilotTool } from "./apply-copilot";
import { runTool } from "./__tests__/run-tool";

describe("applyCopilotTool guards (no DB / no LLM hit)", () => {
  it("requires auth", async () => {
    const r = await runTool(applyCopilotTool, { jobId: 1 });
    expect(r).toEqual({ drafted: false, jobId: 1, error: "Not authenticated." });
  });
  it("requires a model", async () => {
    const r = await runTool(applyCopilotTool, { jobId: 1, userId: "u1" });
    expect(r).toEqual({ drafted: false, jobId: 1, error: "No model available." });
  });
});
