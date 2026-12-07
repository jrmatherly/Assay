import { DIMENSION_KEYS, EVALUATION_DIMENSIONS, dimensionLabel } from "./evaluation-dimensions";

describe("EVALUATION_DIMENSIONS", () => {
  // These keys are stored in evaluations.dimensions, weights_used and preferences.evaluationWeights.
  it("keeps the stored keys in order", () => {
    expect(DIMENSION_KEYS).toEqual([
      "north_star",
      "cv_match",
      "level",
      "comp",
      "growth",
      "remote",
      "reputation",
      "tech",
      "speed",
      "culture",
    ]);
    expect(EVALUATION_DIMENSIONS.map((d) => d.key)).toEqual(DIMENSION_KEYS);
  });

  it("keeps the default weights, which sum to 100", () => {
    const weights = EVALUATION_DIMENSIONS.map((d) => d.weight);
    expect(weights).toEqual([25, 15, 15, 10, 10, 5, 5, 5, 5, 5]);
    expect(weights.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("gives every AI-judged factor a prompt line, and every factor a description", () => {
    for (const d of EVALUATION_DIMENSIONS) {
      expect(d.description.length).toBeGreaterThan(0);
      if (d.source === "llm") expect(d.prompt?.length).toBeGreaterThan(0);
    }
  });

  // The evaluation and Best for me both read the Profile headline, else the CV's (candidateHeadline).
  it("says target roles replace the headline", () => {
    expect(EVALUATION_DIMENSIONS.find((d) => d.key === "north_star")?.description).toBe(
      "How closely the job matches the roles you're aiming for. Uses your headline until you add target roles.",
    );
  });
});

describe("dimensionLabel", () => {
  it("names a factor in plain words, and title-cases a key it does not know", () => {
    expect(dimensionLabel("speed")).toBe("Hiring speed");
    expect(dimensionLabel("remote")).toBe("Remote or on-site");
    expect(dimensionLabel("new_key")).toBe("New Key");
  });

  // Most postings list no skills, so the model must not anchor on an empty overlap.
  it("tells the model to judge cv_match from the description when there is no baseline", () => {
    expect(EVALUATION_DIMENSIONS.find((d) => d.key === "cv_match")?.prompt).toBe(
      "how well the CV evidence meets the JD (anchor on the overlap baseline above when there is one; otherwise judge from the description).",
    );
  });
});
