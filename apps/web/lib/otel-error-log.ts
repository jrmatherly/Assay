import { diag, DiagConsoleLogger, DiagLogLevel } from "@opentelemetry/api";

/**
 * The OpenTelemetry SDK reports a failed export through `diag`, which discards everything until a
 * logger is set. Call this before the SDK is created: an `OTEL_LOG_LEVEL` setting then replaces it.
 */
export function logOtelErrors(): void {
  diag.setLogger(new DiagConsoleLogger(), { logLevel: DiagLogLevel.ERROR, suppressOverrideMessage: true });
}
