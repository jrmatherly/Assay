import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "../content/docs");
const pages = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".mdx")).map((f) => join(root, f));
const read = (page: string) => readFileSync(join(root, `${page}.mdx`), "utf8");
const parts = (f: string) => readFileSync(f, "utf8").split(/^---$/m);
const frontmatter = (f: string) => parts(f)[1] ?? "";
const body = (f: string) => parts(f).slice(2).join("---");

test("no page puts a token in its frontmatter", () => {
  for (const f of pages) assert.doesNotMatch(frontmatter(f), /@@/, f);
});
test("no heading holds a token, because it would reach the TOC slug", () => {
  for (const f of pages) for (const line of body(f).split("\n")) if (/^#{1,6}\s/.test(line)) assert.doesNotMatch(line, /@@/, f);
});
test("every token is upper case and underscores", () => {
  for (const f of pages) for (const m of body(f).match(/@@.*?@@/g) ?? []) assert.match(m, /^@@[A-Z_]+@@$/, `${f}: ${m}`);
});
// The image build runs this with the private denylist too; the regex rules alone (private addresses,
// emails, MACs, long tokens) caught 10.42.0.0/16 only in CI on 2026-12-11.
test("the pages pass scrub-check's regex rules", () => {
  execFileSync(join(import.meta.dirname, "../../scrub-check.sh"), { env: { ...process.env, SCRUB_DENYLIST: "" }, stdio: "pipe" });
});
test("the pages the app links to exist", () => {
  for (const p of ["privacy", "terms", "about", "contact", "pricing", "api"]) assert.ok(existsSync(join(root, `${p}.mdx`)), p);
});
test("the legal pages name the operator, the law, the contact and the date through tokens", () => {
  for (const p of ["privacy", "terms"]) for (const t of ["OPERATOR_NAME", "CONTACT_EMAIL", "LEGAL_EFFECTIVE_DATE"]) assert.match(read(p), new RegExp(`@@${t}@@`));
  assert.match(read("terms"), /@@GOVERNING_LAW@@/);
  assert.match(read("privacy"), /^@@DATA_RECIPIENTS@@$/m);
  assert.match(read("privacy"), /@@DATA_LOCATION@@/);
  assert.match(read("pricing"), /^@@PRICING_PLANS@@$/m);
});
test("no page names a real operator", () => {
  for (const f of pages) assert.doesNotMatch(readFileSync(f, "utf8"), /matherly|MatherlyNet|hust\.so|ever\.co/i, f);
});
