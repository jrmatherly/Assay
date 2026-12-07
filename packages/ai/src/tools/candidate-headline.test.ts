import { candidateHeadline } from "./candidate-headline";

describe("candidateHeadline", () => {
  it("prefers the Profile headline", () => {
    expect(candidateHeadline("Staff Engineer, platform", { headline: "Backend engineer" })).toBe(
      "Staff Engineer, platform",
    );
  });

  it.each([
    ["missing", null],
    ["blank", "   "],
    ["not text", 42],
  ])("falls back to the CV's when the Profile one is %s", (_label, profile) => {
    expect(candidateHeadline(profile, { headline: " Backend engineer " })).toBe("Backend engineer");
  });

  it("is null with neither", () => {
    expect(candidateHeadline(null, null)).toBeNull();
    expect(candidateHeadline("", { headline: "  " })).toBeNull();
    expect(candidateHeadline(undefined, { headline: ["Engineer"] })).toBeNull();
  });

  it("trims the Profile headline", () => {
    expect(candidateHeadline("  Data Scientist ", null)).toBe("Data Scientist");
  });
});
