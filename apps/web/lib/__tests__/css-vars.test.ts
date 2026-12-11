/**
 * A component that reads a CSS variable gets it from apps/web/app/globals.css. An undefined one
 * fails silently: the admin charts read hsl(var(--chart-1)) and friends, none of which existed, so
 * every bar drew black and the lines not at all (2026-12-11).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..", "..", "..");
const css = readFileSync(join(ROOT, "apps/web/app/globals.css"), "utf8");
const defined = new Set([...css.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)].map((m) => m[1]));
const files = execFileSync("git", ["ls-files", "apps/web/*.ts", "apps/web/*.tsx", "packages/ui/src/*.tsx"], {
  cwd: ROOT,
  encoding: "utf8",
})
  .split("\n")
  .filter((f) => f && !f.includes("__tests__"));

describe("CSS variables read from components", () => {
  it("are all defined in globals.css", () => {
    const missing = files.flatMap((f) =>
      [...readFileSync(join(ROOT, f), "utf8").matchAll(/var\((--[a-zA-Z0-9-]+)/g)]
        .map((m) => m[1]!)
        .filter((name) => !defined.has(name))
        .map((name) => `${f}: ${name}`),
    );
    expect(missing).toEqual([]);
  });

  it("are never wrapped in hsl(): the theme's colours are oklch", () => {
    const wrapped = files.filter((f) => /hsl\(var\(--/.test(readFileSync(join(ROOT, f), "utf8")));
    expect(wrapped).toEqual([]);
  });
});
