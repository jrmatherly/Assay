/**
 * The breadcrumb links each section to its index page, except a section with no index page
 * (`/companies` has none), which shows as plain text. Rendered to static markup: Jest runs in Node.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let mockPathname = "/";
jest.mock("next/navigation", () => ({ usePathname: () => mockPathname }));
jest.mock("lucide-react", () => ({ ChevronRight: () => null, Home: () => null }));
jest.mock("next/link", () => {
  const { createElement: h } = jest.requireActual<typeof import("react")>("react");
  return {
    __esModule: true,
    default: ({ href, children, ...rest }: { href: string; children: unknown }) =>
      h("a", { href, ...rest }, children as never),
  };
});

import { Breadcrumbs } from "@/components/shared/breadcrumbs";

function render(pathname: string) {
  mockPathname = pathname;
  return renderToStaticMarkup(createElement(Breadcrumbs));
}

describe("Breadcrumbs", () => {
  it("shows Companies as text, not a link to the missing /companies page", () => {
    const html = render("/companies/acme");
    expect(html).not.toContain('href="/companies"');
    expect(html).toContain("Companies");
  });

  it("still links a section that has an index page", () => {
    expect(render("/jobs/1")).toContain('href="/jobs"');
  });
});
