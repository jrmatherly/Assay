---
paths:
  - "apps/docs/**"
  - ".deploy/docs/**"
---

# Docs site (`apps/docs`, served at `/docs`)

An Astro site on the Nimbus starter, built into an nginx image that serves it under `/docs/` on the app's host. Design: `docs/superpowers/specs/completed/2026-12-05-docs-site.md`.

## Packages and upgrades

- `apps/docs` is its own pnpm workspace (`apps/docs/pnpm-workspace.yaml`, its own `pnpm-lock.yaml`). Run its scripts as `pnpm --dir apps/docs <script>` and the Nimbus CLI as `pnpm --dir apps/docs exec nimbus-docs <command>`. Never npm or yarn.
- `@cloudflare/nimbus-docs` (`0.20.2`) and `astro` (`7.4.14`) are exact pins, and Renovate does not move them. To upgrade Nimbus, change the pin, install, then run `nimbus-docs migrate --dry-run --diff` and review every change before applying it (`apps/docs/AGENT.md`).
- The starter's files stay byte-identical to the Nimbus starter, so `nimbus-docs diff` and `migrate` apply cleanly: everything under `src/` except `content/`, `middleware.ts` and our files in `src/lib/` (`operator`, `fill`, `tokens`, `pricing`, `services`, `app-links`, each with its test, and `content.test.ts`), plus `AGENT.md`. `apps/docs/` is in `.prettierignore`; do not format it. No test guards this.
- Tests run with `node --test` (`pnpm --dir apps/docs test`), not Jest.

## Pages and tokens

- Operator details reach a page only as `@@KEY@@` tokens, filled at build time by `src/middleware.ts` from the build's environment (`src/lib/operator.ts`). A token is upper case and underscores, sits in a page body, and never in the frontmatter or a heading: the OG image is drawn before the middleware runs, and a heading token would reach the TOC slug. An unknown token fails the build. Tests: `src/lib/content.test.ts`, `src/lib/fill.test.ts`, `src/lib/tokens.test.ts`.
- A page names no real operator, address or host. `apps/docs/scrub-check.sh` refuses private IP addresses, MAC addresses, email addresses, long tokens and every line of the private denylist, in the pages, `public/` and the sentences in `src/lib/services.ts` and `pricing.ts`; the image build runs it, and `src/lib/content.test.ts` runs it too (with the local denylist when `private/` has one, else the regex rules), so a private address such as `10.42.0.0/16` fails `pnpm --dir apps/docs test` instead of only CI's docs image (2026-12-11). Write example ranges from RFC 5737 (`192.0.2.0/24`).
- A link to the app is `https://@@APP_HOST@@/<path>`. In a page, `src/lib/app-links.ts` marks it `data-astro-reload` and `data-astro-prefetch="false"`, because the app shares the docs' origin and Astro's router and prefetch would otherwise fetch it as a docs page; a raw `<a>` in a page, or a link to the app outside `src/content/`, needs both by hand. A link to another docs page is root-relative without the base (`/privacy/`).
- A feature that sends personal data to a new place adds its service id and sentence to `src/lib/services.ts`, the recipient to the privacy page, and a row to the spec's data-handling inventory. An id with no sentence fails the build. Test: `src/lib/services.test.ts`.
- The pricing page reads `packages/stripe/src/plans.ts`, so it and the app cannot disagree. Payments are on only for the exact value `true`. Tests: `src/lib/pricing.test.ts`, `src/lib/operator.test.ts`.
- Search engines find the docs pages through the docs site's own `/docs/sitemap-index.xml`, which the app's `robots.ts` names. Test: `apps/web/lib/__tests__/docs-redirects.test.ts`.

## The image (`.deploy/docs/`)

- The build context is the repository root with the allow-list `.deploy/docs/Dockerfile.dockerignore`. The build needs the pages committed and the full history (`--build-context gitdir=.git`, `fetch-depth: 0`), because each page's "Last updated" date comes from git and the Dockerfile refuses a shallow clone or an undated page. It also needs the denylist as the BuildKit secret `scrub_denylist`, and every build argument its `operator.ts` requires. Test: `apps/web/lib/__tests__/docs-image.test.ts`.
- The release builds the docs image first and with no layer cache: BuildKit leaves secrets out of the cache key, so a cached scrub layer would pass pages never checked against the current denylist. CI builds it with the cache and example values and pushes nothing.
- nginx sends the app's security headers and the docs site's own CSP from `security-headers.conf`, included at server level and again in every `location` that sets a header, because an `add_header` in a location drops the inherited ones. Test: `docs-image.test.ts`.
- The image runs as uid 101 on port 8080. `/healthz` is its probe, outside `/docs`; nginx answers `/docs` with a relative 301 to `/docs/` and every other path with 404.
