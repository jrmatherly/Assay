import type { ShouldExportSpan } from "@langfuse/otel";

// The AI SDK's tracer is named "ai". Next.js request spans (path and query string) stay out.
export const shouldExportAiSpan: ShouldExportSpan = ({ otelSpan }) => otelSpan.instrumentationScope.name === "ai";
