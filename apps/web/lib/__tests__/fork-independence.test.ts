/**
 * The fork runs on its owner's infrastructure, never upstream's.
 *
 * Upstream changes are ported one commit at a time, and a port can bring back a hard-coded host.
 * These checks read the files themselves, so such a port fails here instead of in production.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..", "..", "..");

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

/** `.ts` and `.tsx` source files under `dir`, without tests, `node_modules` or `.next`. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".next" || entry.name === "__tests__") continue;
      out.push(...sourceFiles(rel));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

describe("the jobs API host", () => {
  const files = [...sourceFiles("apps/web"), ...sourceFiles("packages"), "apps/web/.env.example"];
  it.each(files)("%s does not name everjobs.ai", (rel) => {
    expect(read(rel)).not.toMatch(/everjobs\.ai/i);
  });
});

describe("apps/web/proxy.ts", () => {
  it("reads the Supabase URL at run time, not as an inlined literal", () => {
    const proxy = read("apps/web/proxy.ts");
    expect(proxy).not.toMatch(/process\.env\.NEXT_PUBLIC_SUPABASE_URL/);
    // A module-level constant name is folded into a literal and inlined too; only a function parameter is not.
    expect(proxy).toMatch(/runtimeEnv\("NEXT_PUBLIC_SUPABASE_URL"\)/);
  });
});

describe("trigger.config.ts", () => {
  const src = read("trigger.config.ts");
  it("holds no literal project id", () => expect(src).not.toMatch(/proj_[a-z0-9]{8,}/));
  it("reads TRIGGER_PROJECT_REF", () => expect(src).toContain("process.env.TRIGGER_PROJECT_REF"));
});

describe(".deploy/web/Dockerfile", () => {
  const dockerfile = read(".deploy/web/Dockerfile");
  const lines = dockerfile.split("\n");
  const froms = lines.filter((l) => l.startsWith("FROM "));

  it("pins every Node stage by digest", () => {
    const nodeFroms = lines.filter((l) => l.startsWith("FROM node:"));
    expect(nodeFroms.length).toBeGreaterThan(0);
    for (const l of nodeFroms) expect(l).toMatch(/^FROM node:26\.13\.1-alpine[\w.]*@sha256:[0-9a-f]{64}( AS \w+)?$/);
  });
  it("runs as a numeric user", () => expect(lines).toContain("USER 1001:1001"));
  it("declares the docs and marketing URLs as build arguments", () => {
    expect(dockerfile).toContain("ARG NEXT_PUBLIC_DOCS_URL");
    expect(dockerfile).toContain("ARG NEXT_PUBLIC_MARKETING_URL");
  });
  it("has a migrate target and ends with the runner", () => {
    expect(dockerfile).toContain("AS migrate");
    expect(dockerfile).toContain("AS runner");
    expect(froms[froms.length - 1]).toMatch(/AS runner$/);
  });
  it("carries OCI source and revision labels", () => {
    expect(dockerfile).toContain("org.opencontainers.image.source");
    expect(dockerfile).toContain("org.opencontainers.image.revision");
  });
  it("names none of upstream's infrastructure", () => {
    expect(dockerfile).not.toMatch(/gauzy|DigitalOcean|ghcr\.io\/ever-hust|trigger\.ever\.co|phc_[A-Za-z0-9]{20,}/i);
  });
});
