/**
 * The Best for me list says when it cannot rank (the profile is empty) or what automatic
 * evaluation is doing, above the jobs. Rendered to static markup: Jest runs in Node.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("next/link", () => {
  const { createElement: h } = jest.requireActual<typeof import("react")>("react");
  return {
    __esModule: true,
    default: ({ href, children, ...rest }: { href: string; children: unknown }) =>
      h("a", { href, ...rest }, children as never),
  };
});

import { BestForMeNote } from "@/components/canvas/best-for-me-note";

describe("BestForMeNote", () => {
  it("shows the empty-profile note with a link to the profile", () => {
    const html = renderToStaticMarkup(
      createElement(BestForMeNote, {
        note: { text: "Add skills and preferences to your profile to rank these jobs.", href: "/profile" },
      }),
    );
    expect(html).toContain("Add skills and preferences to your profile to rank these jobs.");
    expect(html).toContain('href="/profile"');
    expect(html).toContain('role="status"');
  });

  it("shows a note without a link", () => {
    const html = renderToStaticMarkup(createElement(BestForMeNote, { note: { text: "Scoring your top 5 jobs…" } }));
    expect(html).toContain("Scoring your top 5 jobs…");
    expect(html).not.toContain("<a");
  });

  it("renders nothing without a note", () => {
    expect(renderToStaticMarkup(createElement(BestForMeNote, { note: null }))).toBe("");
  });
});
