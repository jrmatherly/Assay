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

jest.mock("./evaluate-job", () => ({ runEvaluateJob: jest.fn() }));
import { runEvaluateJob } from "./evaluate-job";

describe("batchEvaluateTool results", () => {
  it("reports how many deal-breakers each job hit", async () => {
    const hit = { breaker: "No travel", evidence: "travel 50%" };
    (runEvaluateJob as jest.Mock)
      .mockResolvedValueOnce({
        evaluated: true, jobId: 1, score: 63, band: "not_recommended", jobTitle: "A",
        blocks: { dealBreakers: { hits: [hit], scoreBeforeCap: 92 } },
      })
      .mockResolvedValueOnce({ evaluated: true, jobId: 2, score: 80, band: "worth_it", jobTitle: "B", blocks: {} });
    const r = (await runTool(batchEvaluateTool, { jobIds: [1, 2], userId: "u1", model: {} as never })) as {
      results: { jobId: number; dealBreakerHits: number }[];
    };
    expect(r.results.map((x) => [x.jobId, x.dealBreakerHits])).toEqual([[2, 0], [1, 1]]);
  });
});
