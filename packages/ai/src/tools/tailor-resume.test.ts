import { tailorResumeTool } from "./tailor-resume";
import { runTool } from "./__tests__/run-tool";

describe("tailorResumeTool guards (no DB / no LLM hit)", () => {
  it("requires auth", async () => {
    const r = await runTool(tailorResumeTool, { jobId: 1 });
    expect(r).toEqual({ tailored: false, jobId: 1, error: "Not authenticated." });
  });
  it("requires a model", async () => {
    const r = await runTool(tailorResumeTool, { jobId: 1, userId: "u1" });
    expect(r).toEqual({ tailored: false, jobId: 1, error: "No model available." });
  });
});
