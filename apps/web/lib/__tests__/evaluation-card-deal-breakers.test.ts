/**
 * A job that hits one of the user's saved deal-breakers is capped to "not recommended". The card
 * says which deal-breaker, quotes the posting, and shows the score the job would have had.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// lucide-react's CJS build can't be require()d by this CJS Jest.
jest.mock("lucide-react", () => new Proxy({}, { get: () => () => null }));

import { EvaluationCard, type EvaluationView } from "@/components/canvas/evaluation-card";

function view(blocks: Partial<EvaluationView["blocks"]> = {}): EvaluationView {
  return {
    jobId: 7,
    jobTitle: "Field Engineer",
    companyName: "Acme",
    score: 63,
    score5: 3.2,
    band: "not_recommended",
    jobFamily: "Software Eng",
    archetype: "Backend",
    dimensions: [],
    blocks: {
      roleSummary: "Role.",
      cvMatch: { evidence: [], gaps: [] },
      levelStrategy: "Senior.",
      compDemand: { summary: "Pay.", budgetFit: "unknown" },
      customization: "Tailor.",
      ...blocks,
    },
    recommendation: "Skip.",
  };
}

const render = (v: EvaluationView) => renderToStaticMarkup(createElement(EvaluationCard, { data: v }));

describe("EvaluationCard deal-breakers", () => {
  it("names each deal-breaker hit, quotes the posting and shows the score without it", () => {
    const html = render(
      view({
        dealBreakers: {
          hits: [{ breaker: "No travel", evidence: "travel 50% of the time" }],
          scoreBeforeCap: 92,
        },
      }),
    );
    expect(html).toContain("No travel");
    expect(html).toContain("travel 50% of the time");
    expect(html).toContain("Would score 92 without this");
    // Near the top: before the score breakdown.
    expect(html.indexOf("No travel")).toBeLessThan(html.indexOf("Score breakdown"));
  });

  it("shows no deal-breaker block without hits", () => {
    expect(render(view())).not.toContain("Would score");
  });
});
