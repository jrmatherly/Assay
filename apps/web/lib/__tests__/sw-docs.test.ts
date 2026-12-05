/**
 * The docs site shares the app's origin under /docs. The app's service worker must leave it to
 * the network, so a visitor never gets the app's offline page or a stale docs asset.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";

type Handler = (event: unknown) => void;

function loadFetchHandler(): Handler {
  const handlers: Record<string, Handler> = {};
  const context = createContext({
    URL,
    self: { addEventListener: (type: string, fn: Handler) => (handlers[type] = fn) },
    caches: { match: () => Promise.resolve(undefined), open: () => Promise.resolve({ put: () => Promise.resolve() }) },
    fetch: () => Promise.resolve({ ok: true, clone: () => ({}) }),
  });
  runInContext(readFileSync(join(__dirname, "..", "..", "public", "sw.js"), "utf8"), context);
  return handlers.fetch!;
}

const onFetch = loadFetchHandler();

function respondedTo(url: string): boolean {
  const respondWith = jest.fn();
  onFetch({ request: { method: "GET", mode: "navigate", url }, respondWith });
  return respondWith.mock.calls.length > 0;
}

describe("service worker and the docs site", () => {
  it("leaves docs pages and docs assets to the network", () => {
    for (const url of ["https://a.test/docs", "https://a.test/docs/privacy/", "https://a.test/docs/og.png"]) expect(respondedTo(url)).toBe(false);
  });
  it("still answers the app's own pages", () => expect(respondedTo("https://a.test/dashboard")).toBe(true));
});
