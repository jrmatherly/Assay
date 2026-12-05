import { test } from "node:test";
import assert from "node:assert/strict";
import { fill } from "./fill.ts";

test("fills a token and escapes it in HTML", () => {
  assert.equal(fill("<p>@@OPERATOR_NAME@@</p>", "text/html; charset=utf-8", { OPERATOR_NAME: 'A & B <c> "d"' }), "<p>A &amp; B &lt;c&gt; &quot;d&quot;</p>");
});
test("leaves the value raw in Markdown", () => {
  assert.equal(fill("By @@OPERATOR_NAME@@.", "text/markdown", { OPERATOR_NAME: "A & B" }), "By A & B.");
});
test("renders a list token as a list", () => {
  assert.equal(fill("<p>@@X@@</p>", "text/html", { X: ["a", "b<"] }), "<ul><li>a</li><li>b&lt;</li></ul>");
  assert.equal(fill("@@X@@", "text/markdown", { X: ["a", "b"] }), "- a\n- b");
});
test("refuses a list token that shares its paragraph in HTML", () => {
  assert.throws(() => fill("<p>See @@X@@</p>", "text/html", { X: ["a"] }), /@@X@@/);
});
test("refuses an unknown token", () => {
  assert.throws(() => fill("@@NOPE@@", "text/plain", {}), /@@NOPE@@/);
});
