/**
 * A company logo shows the image when its URL is an absolute http(s) URL, else the company's
 * initial, so a missing or unusable logo never renders as a broken image. The swap after a failed
 * load needs a browser (an image `error` event); Jest runs in Node, so it covers what renders first.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// lucide-react's CJS build can't be require()d by this CJS Jest.
jest.mock("lucide-react", () => new Proxy({}, { get: () => () => null }));

import { CompanyLogo, companyInitial } from "@/components/shared/company-logo";

function render(src: string | null, name: string | null): string {
  return renderToStaticMarkup(createElement(CompanyLogo, { src, name, className: "h-8 w-8" }));
}

describe("CompanyLogo", () => {
  it("renders the image for an absolute https URL", () => {
    const html = render("https://jobicy.com/logo.webp", "brightwheel");
    expect(html).toContain('src="https://jobicy.com/logo.webp"');
    expect(html).toContain('alt="brightwheel logo"');
  });

  // cryptojobslist stores the string "null" as a logo.
  it.each([null, "null", "logo.png"])("shows the initial for %p", (src) => {
    const html = render(src, "brightwheel");
    expect(html).not.toContain("<img");
    expect(html).toContain(">B<");
  });

  it("shows no letter without a company name", () => {
    const html = render(null, null);
    expect(html).not.toContain("<img");
    expect(html).toContain('aria-label="Company logo"');
  });
});

describe("companyInitial", () => {
  it.each([
    ["brightwheel", "B"],
    ["  ñandú labs", "Ñ"],
    ["東京 Corp", "東"],
    ["3M", "3"],
    ["", null],
    ["   ", null],
    [null, null],
  ])("%p → %p", (name, initial) => {
    expect(companyInitial(name)).toBe(initial);
  });
});
