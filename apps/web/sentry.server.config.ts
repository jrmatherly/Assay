// Sentry server-side configuration for Next.js
// Not loaded today: see the note above withSentryConfig in next.config.ts
import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,

  // Langfuse registers the OpenTelemetry provider; Sentry 11 would replace it and drop its spans.
  enableOpenTelemetrySetup: false,

  // Performance Monitoring
  tracesSampleRate: process.env.NODE_ENV === "production" ? 0.1 : 1.0,

  // Set environment
  environment: process.env.NODE_ENV || "development",

  // Release tracking
  release: process.env.NEXT_PUBLIC_APP_VERSION || "dev",

  // Debug in development
  debug: false,
});
