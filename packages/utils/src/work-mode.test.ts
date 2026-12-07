import { WORK_MODES, WORK_MODE_LABELS, workModeOf } from "./work-mode";

describe("workModeOf", () => {
  it("reads a stored work mode", () => {
    expect(workModeOf({ workMode: "hybrid" })).toBe("hybrid");
    expect(workModeOf({ workMode: "onsite", isRemote: false })).toBe("onsite");
  });

  // A row the backfill has not reached: is_remote true still means remote; false proves nothing.
  it("falls back to isRemote, never to on-site", () => {
    expect(workModeOf({ workMode: null, isRemote: true })).toBe("remote");
    expect(workModeOf({ workMode: null, isRemote: false })).toBe("unknown");
    expect(workModeOf({})).toBe("unknown");
  });

  it("ignores a value it does not know", () => {
    expect(workModeOf({ workMode: "bogus", isRemote: false })).toBe("unknown");
  });
});

describe("WORK_MODE_LABELS", () => {
  it("names every work mode", () => {
    expect(WORK_MODES.map((m) => WORK_MODE_LABELS[m])).toEqual(["Remote", "Hybrid", "On-site", "Not stated"]);
  });
});
