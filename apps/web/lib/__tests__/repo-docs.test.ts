/**
 * AGENTS.md and CLAUDE.md name the pnpm the repo pins.
 *
 * Contributors and coding agents read these two files first. pnpm 10 behaves differently from
 * pnpm 9 (for one, it does not run dependency install scripts unless they are allowed), so a doc
 * that names another major leads to a local install that differs from CI and the Docker images.
 * These checks read the root `packageManager` pin and the docs themselves, so a pnpm major bump
 * that leaves the docs behind fails here.
 */
import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..", "..", "..");
const DOCS = ["AGENTS.md", "CLAUDE.md"];

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

type PnpmMention = { line: number; mention: string; major: number };

/** Every pnpm version a text names: "pnpm 9", "**pnpm 9**", "pnpm@9.15.0", "pnpm v10", "pnpm 10+". */
function pnpmMentions(text: string): PnpmMention[] {
  const found: PnpmMention[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const m of line.matchAll(/\bpnpm(?:@|\s+v?)(\d+)/gi)) {
      found.push({ line: i + 1, mention: m[0], major: Number(m[1]) });
    }
  });
  return found;
}

const packageManager =
  (JSON.parse(read("package.json")) as { packageManager?: string })
    .packageManager ?? "";
const pinnedMajor = Number(/^pnpm@(\d+)\.\d+\.\d+/.exec(packageManager)?.[1]);

describe("AGENTS.md and CLAUDE.md name the pinned pnpm major", () => {
  it("the root package.json pins an exact pnpm release", () => {
    expect(packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+/);
    expect(Number.isInteger(pinnedMajor)).toBe(true);
  });

  it("finds every way the docs write a pnpm version, and nothing else", () => {
    const sample =
      '"pnpm@9.15.0" | pnpm 9 (NOT npm) | **pnpm 9** workspaces | pnpm v10 | pnpm 10+';
    expect(pnpmMentions(sample).map((m) => m.major)).toEqual([9, 9, 9, 10, 10]);
    expect(
      pnpmMentions(
        "pnpm install\npnpm-workspace.yaml\npnpm test -- --selectProjects ai\npnpm dev",
      ),
    ).toEqual([]);
  });

  it.each(DOCS)(
    "%s names no pnpm major other than the root packageManager",
    (doc) => {
      const stale = pnpmMentions(read(doc))
        .filter((m) => m.major !== pinnedMajor)
        .map(
          (m) =>
            `${doc}:${m.line} "${m.mention}" (package.json pins ${packageManager})`,
        );
      expect(stale).toEqual([]);
    },
  );
});

/**
 * The agent files (`AGENTS.md`, `CLAUDE.md`, `.claude/rules`, skills, agents) point at code by
 * path, and each rule loads only for files its `paths:` globs match. A rename that leaves either
 * behind sends an agent to a file that is gone, or silently stops a rule from loading.
 */
const AGENT_FILES = [
  ...DOCS,
  ...globSync(".claude/{rules,agents}/*.md", { cwd: ROOT }),
  ...globSync(".claude/skills/*/SKILL.md", { cwd: ROOT }),
].sort();

/** Top-level entries git knows (tracked or new), so gitignored local dirs count the same as in CI. */
const TOP_LEVEL = new Set(
  execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .map((file) => file.split("/")[0]!),
);

/** Backticked repo paths: the first segment is a top-level entry; `:12`, `:12-14` and globs are not part of it. */
function repoPaths(text: string): Array<{ line: number; path: string }> {
  const found: Array<{ line: number; path: string }> = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const [, token] of line.matchAll(/`([^`\s]+)`/g)) {
      const path = token!.replace(/(?::\d+(?:[-,]\d+)*)+$/, "").replace(/[/.,:]+$/, "");
      if (!path.includes("/") || /[*<>{}$]/.test(path)) continue;
      if (!TOP_LEVEL.has(path.split("/")[0]!)) continue;
      // Local env files are gitignored: present on a laptop, absent in CI.
      if (/(^|\/)\.env(\.(?!example$)[^/]*)?$/.test(path)) continue;
      found.push({ line: i + 1, path });
    }
  });
  return found;
}

/** The `paths:` globs in a rule's front matter. */
function ruleGlobs(text: string): string[] {
  const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "";
  return [...front.matchAll(/^\s*-\s*"([^"]+)"\s*$/gm)].map((m) => m[1]!);
}

describe("agent files point at code that exists", () => {
  it("finds repo paths and skips what is not one", () => {
    const sample =
      "`apps/web/proxy.ts:55` `.github/workflows/ci.yml:226-227` `packages/db/drizzle/` " +
      "`apps/web/lib/api-*.ts` `jrmatherly/Assay` `drizzle-orm/pg-core` `apps/web/.env.local` `route.ts`";
    expect(repoPaths(sample).map((p) => p.path)).toEqual([
      "apps/web/proxy.ts",
      ".github/workflows/ci.yml",
      "packages/db/drizzle",
    ]);
  });

  it("reads every agent file", () => {
    expect(AGENT_FILES).toEqual(expect.arrayContaining(["CLAUDE.md", ".claude/rules/api-routes.md"]));
  });

  it.each(AGENT_FILES)("every path %s names exists", (file) => {
    const missing = repoPaths(read(file))
      .filter(({ path }) => !existsSync(join(ROOT, path)))
      .map(({ line, path }) => `${file}:${line} ${path}`);
    expect(missing).toEqual([]);
  });

  it.each(AGENT_FILES.filter((f) => f.startsWith(".claude/rules/")))(
    "every paths: glob in %s matches a file",
    (file) => {
      const dead = ruleGlobs(read(file)).filter(
        (glob) => globSync(glob, { cwd: ROOT, exclude: (p) => p.includes("node_modules") }).length === 0,
      );
      expect(dead).toEqual([]);
    },
  );
});
