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
