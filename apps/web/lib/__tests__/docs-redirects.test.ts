/**
 * The legal and marketing pages live on the docs site at /docs on the app's own origin. The app
 * redirects its old paths there and links them with plain anchors.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import robots from "@/app/robots";
import { DOCS_REDIRECTS } from "@/lib/docs-redirects";

const WEB = join(__dirname, "..", "..");

function read(rel: string): string {
  return readFileSync(join(WEB, rel), "utf8");
}

const config = read("next.config.ts");

describe("docs redirects", () => {
  it("sends the five old paths to their docs pages, at the canonical URL", () => {
    expect(DOCS_REDIRECTS).toEqual(["pricing", "privacy", "terms", "about", "contact"].map((p) => ({ source: `/${p}`, destination: `/docs/${p}/`, permanent: false })));
  });
  it("next.config.ts uses the list and reads no docs or marketing URL", () => {
    expect(config).toContain("...DOCS_REDIRECTS");
    expect(config).not.toMatch(/NEXT_PUBLIC_(MARKETING|DOCS)_URL|hust\.so|source: "\/docs\/api"/);
    expect(config).toContain('source: "/signup"');
  });
  it("the 404 page links pricing only when payments are on", () => {
    expect(read("app/not-found.tsx")).toMatch(/PAYMENTS_ENABLED && \([\s\S]{0,200}href="\/pricing"/);
  });
  it("the login page still uses plain anchors for the legal links", () => {
    expect(read("app/(auth)/login/page.tsx")).toMatch(/<a href="\/terms"/);
    expect(read("app/(auth)/login/page.tsx")).toMatch(/<a href="\/privacy"/);
  });
  it("the login page offers the source beside the legal links (AGPL section 13)", () => {
    expect(read("app/(auth)/login/page.tsx")).toMatch(/<a href="\/privacy"[\s\S]{0,400}<a href="\/docs\/about\/"[^>]*>\s*Source\s*<\/a>/);
  });
});

describe("robots.txt", () => {
  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_APP_URL;
  });

  it("robots.txt names the app's sitemap and the docs site's", () => {
    expect(robots().sitemap).toEqual(["https://assay.matherly.net/sitemap.xml", "https://assay.matherly.net/docs/sitemap-index.xml"]);
  });
  it("robots.txt does not disallow the docs", () => {
    const rules = robots().rules as { disallow: string[] }[];
    expect(rules.flatMap((r) => r.disallow).filter((d) => "/docs/".startsWith(d))).toEqual([]);
  });
});
