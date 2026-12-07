/**
 * Profile → What matters most: one weight per evaluation dimension with its share, saved as
 * preferences.evaluationWeights; "Reset to defaults" sends null, which deletes it. Rendered to
 * static markup; the mutation's options are captured to run the save.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

type MutationOptions = { mutationFn: (weights: Record<string, number> | null) => Promise<unknown> };
let mockOptions: MutationOptions | null = null;
jest.mock("@tanstack/react-query", () => ({
  useMutation: (options: MutationOptions) => {
    mockOptions = options;
    return { mutate: jest.fn(), isPending: false };
  },
}));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("lucide-react", () => new Proxy({}, { get: () => () => null }));

import { EvaluationPrioritiesCard } from "@/components/profile/evaluation-priorities-card";

const dimensions = [
  { key: "north_star", label: "North Star alignment", weight: 25 },
  { key: "comp", label: "Comp", weight: 75 },
];
const render = (initial?: Record<string, number>) =>
  renderToStaticMarkup(createElement(EvaluationPrioritiesCard, { dimensions, initial }));

describe("EvaluationPrioritiesCard", () => {
  it("shows each dimension with its default weight and share", () => {
    const html = render();
    expect(html).toContain("What matters most");
    expect(html).toContain("North Star alignment");
    expect(html).toMatch(/value="25"/);
    expect(html).toContain("25%");
    expect(html).toContain("75%");
  });

  it("keeps Save off until a weight changes, so an untouched Save stores nothing", () => {
    expect(render()).toMatch(/<button[^>]*type="submit"[^>]*disabled=""[^>]*>Save/);
  });

  it("shows a saved weight", () => {
    expect(render({ comp: 25 })).toContain("50%");
  });

  it("saves the weights, and Reset sends null", async () => {
    render();
    const fetchMock = jest.fn(async () => ({ ok: true }));
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    await mockOptions!.mutationFn({ north_star: 25, comp: 30 });
    await mockOptions!.mutationFn(null);

    const bodies = (fetchMock.mock.calls as unknown as [string, { body: string }][]).map(([, init]) => JSON.parse(init.body));
    expect(bodies).toEqual([
      { preferences: { evaluationWeights: { north_star: 25, comp: 30 } } },
      { preferences: { evaluationWeights: null } },
    ]);
  });
});
