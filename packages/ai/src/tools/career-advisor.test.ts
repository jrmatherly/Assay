import { careerAdvisorTool } from "./career-advisor";
import { runTool } from "./__tests__/run-tool";

describe("careerAdvisorTool guards (no DB / no LLM hit)", () => {
  it("requires auth", async () => {
    const r = await runTool(careerAdvisorTool, {});
    expect(r).toEqual({ advised: false, error: "Not authenticated." });
  });
  it("requires a model", async () => {
    const r = await runTool(careerAdvisorTool, { userId: "u1" });
    expect(r).toEqual({ advised: false, error: "No model available." });
  });
});
