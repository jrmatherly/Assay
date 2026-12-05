import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";
import nimbus, {
  defineConfig as defineNimbusConfig,
} from "@cloudflare/nimbus-docs";
import { tableScroll } from "@cloudflare/nimbus-docs/markdown";
import { loadOperator } from "./src/lib/operator.ts";
import { appLinks } from "./src/lib/app-links.ts";

// Fails the build when an operator value is missing or malformed.
const op = loadOperator(process.env);

const nimbusConfig = defineNimbusConfig({
  // The canonical origin is baked into canonical links, the sitemap and
  // llms.txt at build time. The site is served under /docs on the app's host.
  site: op.appUrl,
  title: op.appName,
  description:
    `How to use and self-host ${op.appName}, the AI job search app, and the operator's privacy and terms.`,
  locale: "en",
  github: op.sourceUrl,
  editPattern: `${op.sourceUrl}/edit/develop/apps/docs/{path}`,
  socialImageAlt: `${op.appName} documentation`,
  // The app owns the origin root, so no /.well-known files are emitted.
  agents: { discovery: false },
});

export default defineConfig({
  base: "/docs",
  // nimbus:adapter
  output: "static",
  // Tailwind v4 through its Vite plugin: the PostCSS plugin does not build
  // under Astro 7's Vite 8 bundler.
  vite: {
    plugins: [tailwindcss()],
  },
  // Hover-prefetch link targets so full-page navigations feel instant without
  // a client-side router.
  prefetch: {
    prefetchAll: true,
    defaultStrategy: "hover",
  },
  integrations: [
    nimbus(nimbusConfig, {
      // Every rule is on, so pages written by different hands keep one
      // shape. `pnpm lint:docs` runs them, and so does the image build.
      rules: {
        "nimbus/bare-url": "error",
        "nimbus/code-block-lang": "error",
        "nimbus/code-block-prompt-prefix": "error",
        "nimbus/description-required": "error",
        "nimbus/duplicate-heading-text": "error",
        "nimbus/emphasis-style": "error",
        "nimbus/frontmatter-shape": "error",
        "nimbus/heading-hierarchy": "error",
        "nimbus/heading-punctuation": "error",
        "nimbus/image-ref": "error",
        "nimbus/internal-link": "error",
        "nimbus/list-marker-style": "error",
        "nimbus/no-self-host-url": "error",
        "nimbus/single-h1": "error",
      },
      // Wrap wide tables so they scroll instead of overflowing the page
      // (styled by `.nb-table-scroll` in src/styles/prose.css). App links get a
      // full page load, not the docs' client router or prefetch.
      markdown: {
        hastPlugins: [tableScroll(), appLinks()],
      },
    }),
  ],
});
