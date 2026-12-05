import { test } from "node:test";
import assert from "node:assert/strict";
import { appLinks } from "./app-links.ts";

const visit = (appLinks() as unknown as { element: { visit(n: unknown): unknown } }).element.visit;
const a = (href: string) => ({ type: "element", tagName: "a", properties: { href }, children: [] });

test("marks an app link for a full page load without prefetch", () => {
  assert.deepEqual((visit(a("https://@@APP_HOST@@/login")) as { properties: unknown }).properties, {
    href: "https://@@APP_HOST@@/login",
    dataAstroReload: "",
    dataAstroPrefetch: "false",
  });
});
test("leaves docs and other links alone", () => {
  assert.equal(visit(a("/privacy/")), undefined);
  assert.equal(visit(a("https://@@SOURCE_REPO@@/security")), undefined);
});
