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

const render = (initial?: Record<string, number>) =>
  renderToStaticMarkup(createElement(EvaluationPrioritiesCard, { initial }));

describe("EvaluationPrioritiesCard", () => {
  it("shows each factor's plain name, description, source and default share", () => {
    const html = render();
    expect(html).toContain("What matters most");
    expect(html).toContain("Hiring speed");
    expect(html).toContain("The AI&#x27;s rough estimate of how quickly the process reaches an offer.");
    expect(html).toContain(">AI<");
    expect(html).toContain(">Rules<");
    expect(html).toMatch(/value="25"/);
    expect(html).toContain("25%");
  });

  it("keeps Save off until a weight changes, so an untouched Save stores nothing", () => {
    expect(render()).toMatch(/<button[^>]*type="submit"[^>]*disabled=""[^>]*>Save/);
  });

  it("shows a saved weight", () => {
    // comp 55 of a total of 145 (the other nine at their defaults) is 38%.
    expect(render({ comp: 55 })).toContain("38%");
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

  it("rejects a refused save with the message to show, and none for a 429", async () => {
    render();
    const respond = (status: number, body: unknown) =>
      jest.fn(async () => ({ ok: false, status, json: async () => body }));

    (globalThis as { fetch: unknown }).fetch = respond(401, { error: "Unauthorized" });
    await expect(mockOptions!.mutationFn({ comp: 30 })).rejects.toMatchObject({
      userMessage: "Your session has ended. Sign in again to save.",
    });

    (globalThis as { fetch: unknown }).fetch = respond(429, { error: "Too many requests" });
    await expect(mockOptions!.mutationFn({ comp: 30 })).rejects.toMatchObject({ userMessage: null });

    // A body that is not JSON (a proxy's HTML page) still gives the generic message.
    (globalThis as { fetch: unknown }).fetch = jest.fn(async () => ({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError("Unexpected token <");
      },
    }));
    await expect(mockOptions!.mutationFn({ comp: 30 })).rejects.toMatchObject({
      userMessage: "Couldn't save. Please try again.",
    });
  });
});
