import type { NextConfig } from "next";
import { join } from "node:path";
import withBundleAnalyzer from "@next/bundle-analyzer";
import { withSentryConfig } from "@sentry/nextjs/config";
import createNextIntlPlugin from "next-intl/plugin";
import { DOCS_REDIRECTS } from "./lib/docs-redirects";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const nextConfig: NextConfig = {
  // Self-contained server bundle for the container image (DOKS/k8s deploy). Vercel ignores this.
  output: "standalone",
  // In a pnpm/Turborepo monorepo, trace workspace deps from the repo root so the standalone
  // bundle includes the @ever-hust/* packages, not just apps/web.
  outputFileTracingRoot: join(import.meta.dirname, "../../"),
  // The job sync geocodes from a data file read at run time (packages/triggers/src/ingest/gazetteer.ts),
  // which no import points at, so the trace would leave it out of the standalone bundle.
  outputFileTracingIncludes: {
    "/api/jobs/sync": ["../../packages/triggers/data/**"],
    "/api/cron/backfill-coordinates": ["../../packages/triggers/data/**"],
    "/api/cron/purge-out-of-country": ["../../packages/triggers/data/**"],
  },

  // Instrumentation (apps/web/instrumentation.ts) is auto-detected by Next.js 16+
  transpilePackages: ["@ever-hust/ui", "@ever-hust/auth", "@ever-hust/db", "@ever-hust/utils", "@ever-hust/cv-parser", "@ever-hust/supabase", "@ever-hust/plugin"],

  // Enable response compression (gzip/brotli)
  compress: true,

  // Tree-shake barrel exports for icon and UI libraries
  experimental: {
    optimizePackageImports: ["lucide-react", "recharts"],
  },

  // Remove the X-Powered-By header to reduce fingerprinting surface
  poweredByHeader: false,

  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "media.licdn.com",
      },
      {
        protocol: "https",
        hostname: "*.supabase.co",
      },
      {
        protocol: "https",
        hostname: "logo.clearbit.com",
      },
    ],
  },

  // Security headers are applied by proxy.ts (Next.js 16.1 proxy, formerly middleware)
  // which provides environment-aware CSP, HSTS, and auth redirects for all matched routes.
  // No headers() config here to avoid duplication / mismatched values.

  // The pricing, legal, about and contact pages live on the docs site, served at /docs on
  // this origin. Redirect the old in-app paths there so existing links don't 404.
  async redirects() {
    return [
      ...DOCS_REDIRECTS,
      // There is no /signup page; sign-up is a mode of the login page, which stores ?ref=.
      // Referral links sent before T-2974 point here. Next.js carries the incoming query
      // (ref) over to the destination, and the destination's mode=signup wins.
      { source: "/signup", destination: "/login?mode=signup", permanent: false },
    ];
  },
};

const analyzer = withBundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

const configWithIntl = withNextIntl(analyzer(nextConfig));

// withSentryConfig instruments the build and uploads source maps when SENTRY_AUTH_TOKEN is in
// the build env. It does NOT start Sentry: the build is Turbopack, which loads none of
// sentry.{client,server,edge}.config.ts, and nothing imports them, so no error is reported
// even with NEXT_PUBLIC_SENTRY_DSN set. Turning it on means: initialise the client in
// instrumentation-client.ts; import the server and edge configs from register() in
// instrumentation.ts, on the path without Langfuse keys too; and export onRequestError.
// OpenTelemetry keeps the first tracer provider registered, and the Next.js SDK registers its
// own by default, so Sentry needs enableOpenTelemetrySetup: false or the Langfuse NodeSDK gets
// no spans. Sentry 11 also needs dataCollection set to say what it may send.
export default withSentryConfig(configWithIntl, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: true,
});
