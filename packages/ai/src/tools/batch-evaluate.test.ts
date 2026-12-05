import { batchEvaluateTool } from "./batch-evaluate";
import { zodInput } from "./__tests__/zod-input";
import { runTool } from "./__tests__/run-tool";

describe("batchEvaluateTool guards (no DB / no LLM hit)", () => {
  it("requires auth", async () => {
    const r = await runTool(batchEvaluateTool, { jobIds: [1, 2] });
    expect(r).toEqual({ evaluated: false, error: "Not authenticated." });
  });
  it("requires a model", async () => {
    const r = await runTool(batchEvaluateTool, { jobIds: [1], userId: "u1" });
    expect(r).toEqual({ evaluated: false, error: "No model available." });
  });
  it("validates jobIds", () => {
    expect(zodInput(batchEvaluateTool).safeParse({ jobIds: [] }).success).toBe(false);
    expect(zodInput(batchEvaluateTool).safeParse({ jobIds: [1, 2, 3] }).success).toBe(true);
  });
});
