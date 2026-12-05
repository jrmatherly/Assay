import { draftCoverLetterTool } from "./draft-cover-letter";
import { runTool } from "./__tests__/run-tool";

describe("draftCoverLetterTool guards (no DB / no LLM hit)", () => {
  it("requires auth", async () => {
    const r = await runTool(draftCoverLetterTool, { jobId: 1, tone: "professional" });
    expect(r).toEqual({ drafted: false, jobId: 1, error: "Not authenticated." });
  });
  it("requires a model", async () => {
    const r = await runTool(draftCoverLetterTool, { jobId: 1, tone: "professional", userId: "u1" });
    expect(r).toEqual({ drafted: false, jobId: 1, error: "No model available." });
  });
});
