import { prepInterviewTool } from "./prep-interview";
import { runTool } from "./__tests__/run-tool";

describe("prepInterviewTool guards (no DB / no LLM hit)", () => {
  it("requires auth", async () => {
    const r = await runTool(prepInterviewTool, { jobId: 1 });
    expect(r).toEqual({ prepped: false, jobId: 1, error: "Not authenticated." });
  });
  it("requires a model", async () => {
    const r = await runTool(prepInterviewTool, { jobId: 1, userId: "u1" });
    expect(r).toEqual({ prepped: false, jobId: 1, error: "No model available." });
  });
});
