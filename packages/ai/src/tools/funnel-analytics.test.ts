import { funnelAnalyticsTool } from "./funnel-analytics";
import { runTool } from "./__tests__/run-tool";

describe("funnelAnalyticsTool", () => {
  it("returns not-authenticated when userId is missing (no DB hit)", async () => {
    const result = await runTool(funnelAnalyticsTool, {});
    expect(result).toEqual({ error: "Not authenticated.", total: 0 });
  });
});
