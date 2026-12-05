import { draftOutreachTool } from "./draft-outreach";
import { runTool } from "./__tests__/run-tool";

describe("draftOutreachTool guards (no DB / no LLM hit)", () => {
  it("requires auth", async () => {
    const r = await runTool(draftOutreachTool, { jobId: 1, contactType: "recruiter" });
    expect(r).toEqual({ drafted: false, jobId: 1, error: "Not authenticated." });
  });
  it("requires a model", async () => {
    const r = await runTool(draftOutreachTool, { jobId: 1, contactType: "recruiter", userId: "u1" });
    expect(r).toEqual({ drafted: false, jobId: 1, error: "No model available." });
  });
});
