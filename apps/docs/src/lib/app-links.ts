import type { HastPluginDefinition } from "@cloudflare/nimbus-docs/markdown";

type Anchor = { type: "element"; tagName: "a"; properties?: Record<string, unknown>; children?: unknown[] };

/**
 * Marks links to the app (`https://@@APP_HOST@@/...`) for a full page load.
 * The app shares the docs' origin, so Astro's ClientRouter and prefetchAll
 * would otherwise fetch an app page as if it were a docs page.
 */
export function appLinks(): HastPluginDefinition {
  const plugin = {
    name: "assay:app-links",
    element: {
      filter: ["a"],
      visit(node: Anchor) {
        const href = node.properties?.href;
        if (typeof href !== "string" || !href.startsWith("https://@@APP_HOST@@")) return;
        return { ...node, properties: { ...node.properties, dataAstroReload: "", dataAstroPrefetch: "false" } };
      },
    },
  };
  return plugin as unknown as HastPluginDefinition;
}
