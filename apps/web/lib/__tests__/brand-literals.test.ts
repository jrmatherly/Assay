/**
 * The site says Assay. "Hust" and upstream's domains and support address stay only in comments,
 * markdown and the lines `brand-allowlist.txt` names with a reason. An upstream port that brings a
 * visible "Hust" back fails here.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..", "..", "..");

/** `path | text the line contains | reason`, one per line. */
const allowlist = readFileSync(join(__dirname, "brand-allowlist.txt"), "utf8")
  .split("\n")
  .filter((l) => l.trim() && !l.startsWith("#"))
  .map((l) => {
    const [path = "", text = ""] = l.split(" | ");
    return { path, text };
  });

// `#` starts a comment only in env and YAML files: in a prompt template it is a markdown heading.
const isComment = (path: string, code: string) =>
  /^\s*(\/\/|\/\*|\*|\{\/\*)/.test(code) || (/\.env|\.ya?ml$/.test(path) && /^\s*#/.test(code));

function brandLines(): string[] {
  let out = "";
  try {
    out = execFileSync(
      "git",
      ["grep", "--untracked", "-nIwE", String.raw`Hust|hust\.so|support@ever\.co`, "--", "apps", "packages", ".github", ":!*.test.*", ":!apps/docs", ":!*.md", ":!apps/web/lib/__tests__/brand-allowlist.txt"],
      { cwd: ROOT, encoding: "utf8" },
    );
  } catch (err) {
    // git grep exits 1 when nothing matches.
    if ((err as { status?: number }).status !== 1) throw err;
  }
  return out.split("\n").filter(Boolean);
}

const LINES = brandLines();

describe("brand literals", () => {
  it("ships no Hust brand outside the allowlist", () => {
    const offending = LINES.filter((line) => {
      const [path = "", , ...rest] = line.split(":");
      const code = rest.join(":");
      if (isComment(path, code)) return false;
      return !allowlist.some((a) => a.path === path && code.includes(a.text));
    });
    expect(offending).toEqual([]);
  });

  it("has no stale allowlist entries", () => {
    const stale = allowlist.filter((a) => !LINES.some((l) => l.startsWith(`${a.path}:`) && l.includes(a.text)));
    expect(stale).toEqual([]);
  });
});
