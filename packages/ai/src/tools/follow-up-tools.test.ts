import { followUpSuggestionsTool } from "./follow-up-suggestions";
import { recordFollowUpTool } from "./record-follow-up";
import { zodInput } from "./__tests__/zod-input";
import { runTool } from "./__tests__/run-tool";

describe("follow-up tools guards (no DB hit)", () => {
  it("followUpSuggestions requires auth", async () => {
    const r = await runTool(followUpSuggestionsTool, {});
    expect(r).toEqual({ error: "Not authenticated.", suggestions: [], count: 0 });
  });

  it("recordFollowUp requires auth", async () => {
    const r = await runTool(recordFollowUpTool, { applicationId: 1 });
    expect(r).toEqual({ recorded: false, applicationId: 1, error: "Not authenticated." });
  });

  it("recordFollowUp validates applicationId", () => {
    expect(zodInput(recordFollowUpTool).safeParse({ applicationId: 0 }).success).toBe(false);
    expect(zodInput(recordFollowUpTool).safeParse({ applicationId: 5 }).success).toBe(true);
  });
});
