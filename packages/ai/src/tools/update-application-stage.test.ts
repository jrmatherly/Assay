import { updateApplicationStageTool } from "./update-application-stage";
import { zodInput } from "./__tests__/zod-input";
import { runTool } from "./__tests__/run-tool";

describe("updateApplicationStageTool", () => {
  it("accepts a valid stage and rejects an invalid one", () => {
    const schema = zodInput(updateApplicationStageTool);
    expect(schema.safeParse({ applicationId: 1, stage: "interviewing" }).success).toBe(true);
    expect(schema.safeParse({ applicationId: 1, stage: "ghosted" }).success).toBe(false);
    expect(schema.safeParse({ applicationId: 0, stage: "applied" }).success).toBe(false);
  });

  it("returns not-authenticated when userId is missing (no DB hit)", async () => {
    const result = await runTool(updateApplicationStageTool, { applicationId: 1, stage: "applied" });
    expect(result).toEqual({
      updated: false,
      applicationId: 1,
      error: "Not authenticated.",
    });
  });
});
