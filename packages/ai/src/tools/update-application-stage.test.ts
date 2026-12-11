const mockSetApplicationStage = jest.fn();
jest.mock("../pipeline/set-stage", () => ({
  setApplicationStage: (...args: unknown[]) => mockSetApplicationStage(...args),
}));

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

  it("moves the stage through setApplicationStage, as a manual change", async () => {
    mockSetApplicationStage.mockResolvedValueOnce(true);
    const result = await runTool(updateApplicationStageTool, {
      applicationId: 1,
      stage: "applied",
      userId: "user-1",
    });
    expect(result).toEqual({ updated: true, applicationId: 1, stage: "applied" });
    expect(mockSetApplicationStage).toHaveBeenCalledWith("user-1", 1, "applied");
    expect(mockSetApplicationStage.mock.calls[0]).toHaveLength(3);
  });
});
