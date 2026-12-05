/**
 * The docs image (.deploy/docs) is published only by the release workflow, so a regression in it
 * would cost a tag. These checks read the files as text and run in every test pass.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..", "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

const dockerfile = read(".deploy/docs/Dockerfile");
const nginx = read(".deploy/docs/nginx.conf");

const BUILD_ARGS = [
  "NEXT_PUBLIC_APP_URL",
  "NEXT_PUBLIC_APP_NAME",
  "NEXT_PUBLIC_HUST_PAYMENTS_ENABLED",
  "DOCS_OPERATOR_NAME",
  "DOCS_CONTACT_EMAIL",
  "DOCS_GOVERNING_LAW",
  "DOCS_DATA_LOCATION",
  "DOCS_DATA_SERVICES",
  "DOCS_SMTP_PROVIDER",
  "DOCS_LEGAL_EFFECTIVE_DATE",
  "SOURCE_URL",
  "GIT_SHA",
];

/** Each top-level `location ... { ... }` block of nginx.conf (none of ours nest). */
function locations(conf: string): string[] {
  return [...conf.matchAll(/^\s*location\b[^{]*\{[^}]*\}/gm)].map((m) => m[0]);
}

describe(".deploy/docs/Dockerfile", () => {
  it("pins Node by digest and nginx-unprivileged by digest", () => {
    const froms = dockerfile.match(/^FROM .+$/gm) ?? [];
    const images = froms.filter((line) => !/^FROM scratch\b/.test(line));
    expect(images.some((l) => /^FROM node:/.test(l))).toBe(true);
    expect(images.some((l) => /^FROM nginxinc\/nginx-unprivileged:/.test(l))).toBe(true);
    for (const line of images) expect(line).toMatch(/@sha256:[0-9a-f]{64}/);
  });

  it("requires the scrub secret", () => {
    expect(dockerfile).toMatch(/--mount=type=secret,id=scrub_denylist,required=true/);
  });

  it("refuses a shallow clone", () => {
    expect(dockerfile).toMatch(/is-shallow-repository/);
  });

  it("builds before it lints and type-checks", () => {
    const build = dockerfile.indexOf("pnpm build");
    const lint = dockerfile.indexOf("pnpm lint:docs");
    const types = dockerfile.indexOf("pnpm typecheck");
    expect(build).toBeGreaterThan(-1);
    expect(lint).toBeGreaterThan(build);
    expect(types).toBeGreaterThan(lint);
  });

  it("fails on an unfilled token", () => {
    expect(dockerfile).toMatch(/@@\[A-Z_\]/);
  });

  it("serves the site under /docs", () => {
    expect(dockerfile).toMatch(/COPY --from=build \S+\/dist \/usr\/share\/nginx\/html\/docs/);
  });

  it.each(BUILD_ARGS)("declares the build argument %s", (name) => {
    expect(dockerfile).toMatch(new RegExp(`^ARG ${name}$`, "m"));
  });
});

describe(".deploy/docs/nginx.conf", () => {
  it("sends the security headers from every location that sets a header", () => {
    const withHeaders = locations(nginx).filter((block) => /add_header/.test(block));
    expect(withHeaders.length).toBeGreaterThan(0);
    for (const block of withHeaders) expect(block).toMatch(/include \/etc\/nginx\/security-headers\.conf;/);
  });

  it("sends the security headers at server level too", () => {
    const outside = nginx.replace(/^\s*location\b[^{]*\{[^}]*\}/gm, "");
    expect(outside).toMatch(/include \/etc\/nginx\/security-headers\.conf;/);
  });
});
