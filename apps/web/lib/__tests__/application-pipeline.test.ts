// A database that fails with a Drizzle-style error whose message holds the email's text.
jest.mock("@ever-hust/db", () => ({
  db: {
    select: () => {
      throw Object.assign(new Error('Failed query: "Secret subject"'), { cause: { code: "57014" } });
    },
  },
  applications: {},
}));

import { nextStageFor, suggestStageFromEmail, suggestedStageFor } from "../application-pipeline";

describe("nextStageFor (email category → pipeline stage, advance-only)", () => {
  it("rejection sets rejected from any active stage", () => {
    expect(nextStageFor("applied", "rejection")).toBe("rejected");
    expect(nextStageFor("interviewing", "rejection")).toBe("rejected");
    expect(nextStageFor("offer", "rejection")).toBe("rejected");
  });

  it("rejection is a no-op when already terminal", () => {
    expect(nextStageFor("rejected", "rejection")).toBeNull();
    expect(nextStageFor("withdrawn", "rejection")).toBeNull();
  });

  it("offer advances to offer", () => {
    expect(nextStageFor("applied", "offer")).toBe("offer");
    expect(nextStageFor("interviewing", "offer")).toBe("offer");
  });

  it("interview/scheduling advance to interviewing only from earlier stages", () => {
    expect(nextStageFor("saved", "interview")).toBe("interviewing");
    expect(nextStageFor("applied", "interview")).toBe("interviewing");
    expect(nextStageFor("screening", "scheduling")).toBe("interviewing");
    // already at/after interviewing → no change
    expect(nextStageFor("interviewing", "interview")).toBeNull();
    expect(nextStageFor("offer", "interview")).toBeNull();
  });

  it("does not move out of terminal/offer stages (except rejection)", () => {
    expect(nextStageFor("offer", "offer")).toBeNull();
    expect(nextStageFor("rejected", "interview")).toBeNull();
    expect(nextStageFor("withdrawn", "offer")).toBeNull();
  });

  it("neutral categories never change the stage", () => {
    expect(nextStageFor("applied", "recruiter")).toBeNull();
    expect(nextStageFor("applied", "application")).toBeNull();
    expect(nextStageFor("applied", "other")).toBeNull();
  });
});

describe("suggestedStageFor (only a high-confidence label suggests a stage)", () => {
  it("suggests the next stage for a high-confidence label", () => {
    expect(suggestedStageFor("applied", { category: "interview", confidence: "high" })).toBe("interviewing");
    expect(suggestedStageFor("offer", { category: "rejection", confidence: "high" })).toBe("rejected");
  });

  it("suggests nothing below high confidence or without a label", () => {
    expect(suggestedStageFor("applied", { category: "interview", confidence: "medium" })).toBeNull();
    expect(suggestedStageFor("applied", { category: "interview", confidence: "low" })).toBeNull();
    expect(suggestedStageFor("applied", null)).toBeNull();
  });

  it("suggests nothing when the category moves no stage", () => {
    expect(suggestedStageFor("applied", { category: "recruiter", confidence: "high" })).toBeNull();
    expect(suggestedStageFor("rejected", { category: "offer", confidence: "high" })).toBeNull();
    expect(suggestedStageFor("interviewing", { category: "scheduling", confidence: "high" })).toBeNull();
  });
});

describe("suggestStageFromEmail never throws", () => {
  it("returns null on a database error and logs its code only", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await expect(
        suggestStageFromEmail("user-1", 3, 55, { category: "interview", confidence: "high" }, null),
      ).resolves.toBeNull();
      expect(warn).toHaveBeenCalledWith("[inbox-sync] suggestion for email 55: 57014");
      expect(JSON.stringify(warn.mock.calls)).not.toContain("Secret subject");
    } finally {
      warn.mockRestore();
    }
  });
});
