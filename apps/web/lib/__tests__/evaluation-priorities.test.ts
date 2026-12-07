/**
 * Profile → What matters most: each evaluation dimension's weight (the user's, else the default)
 * and its share of the total, which is what resolveWeights scores with after renormalizing.
 */
import { priorityRows, toWeightsDraft, validateWeights, weightsChanged, weightsFromDraft } from "../evaluation-priorities";

const dimensions = [
  { key: "north_star", label: "North Star alignment", weight: 25 },
  { key: "comp", label: "Comp", weight: 10 },
  { key: "remote", label: "Remote", weight: 65 },
];

describe("priorityRows", () => {
  it("uses the defaults and their shares when nothing is saved", () => {
    const rows = priorityRows(dimensions, toWeightsDraft(dimensions, undefined));
    expect(rows.map((r) => [r.key, r.weight, r.share])).toEqual([
      ["north_star", "25", 25],
      ["comp", "10", 10],
      ["remote", "65", 65],
    ]);
  });

  it("puts a saved weight over its default and renormalizes the shares", () => {
    const rows = priorityRows(dimensions, toWeightsDraft(dimensions, { comp: 50 }));
    // 25 + 50 + 65 = 140
    expect(rows.map((r) => r.share)).toEqual([18, 36, 46]);
  });

  // Weights saved before keys were checked may hold another name; the card loads without it.
  it("drops a stored key that is not a factor", () => {
    expect(toWeightsDraft(dimensions, JSON.parse('{"constructor": 50, "comp": 20}'))).toEqual({
      north_star: "25",
      comp: "20",
      remote: "65",
    });
  });

  it("keeps a fractional weight the chat learned", () => {
    expect(toWeightsDraft(dimensions, { comp: 12.5 }).comp).toBe("12.5");
  });

  it("ignores a stored key that is not a dimension", () => {
    expect(Object.keys(toWeightsDraft(dimensions, { unknown: 5 }))).toEqual(["north_star", "comp", "remote"]);
  });
});

describe("validateWeights", () => {
  it("refuses all zeros", () => {
    expect(validateWeights({ north_star: "0", comp: "0", remote: "0" })).toBe("At least one weight must be above 0.");
  });

  it("refuses a weight outside 0 to 100 or not a number", () => {
    for (const bad of ["-1", "101", "abc", ""]) {
      expect(validateWeights({ north_star: bad, comp: "10", remote: "5" })).toBe("Each weight must be a number from 0 to 100.");
    }
  });

  it("accepts weights in range", () => {
    expect(validateWeights({ north_star: "25", comp: "12.5", remote: "0" })).toBeNull();
  });
});

describe("weightsFromDraft", () => {
  it("turns the draft into the stored map", () => {
    expect(weightsFromDraft({ north_star: "25", comp: "12.5", remote: "0" })).toEqual({ north_star: 25, comp: 12.5, remote: 0 });
  });
});

describe("weightsChanged", () => {
  it("is false for an untouched card, so Save sends nothing and no score turns stale", () => {
    const loaded = toWeightsDraft(dimensions, { comp: 12.5 });
    expect(weightsChanged(loaded, { ...loaded })).toBe(false);
    expect(weightsChanged(loaded, { ...loaded, comp: "12.50" })).toBe(false);
    expect(weightsChanged(loaded, { ...loaded, comp: "20" })).toBe(true);
  });
});
