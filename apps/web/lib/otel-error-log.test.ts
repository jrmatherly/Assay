/**
 * A trace export that Langfuse (or a proxy in front of it) rejects must leave a line in the log.
 * Without a diag logger the OpenTelemetry SDK drops the failure silently.
 */
import { diag, trace } from "@opentelemetry/api";
import { tracing } from "@opentelemetry/sdk-node";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { logOtelErrors } from "./otel-error-log";

const rejectingExporter = {
  export: (_spans: unknown, done: (result: { code: number; error?: Error }) => void) =>
    done({ code: 1, error: new Error("Bad Request") }),
  shutdown: async () => {},
};

afterEach(() => {
  trace.disable();
  diag.disable();
  jest.restoreAllMocks();
});

it("logs a rejected trace export", async () => {
  const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
  logOtelErrors();

  const provider = new tracing.BasicTracerProvider({
    spanProcessors: [
      new LangfuseSpanProcessor({
        exporter: rejectingExporter as unknown as tracing.SpanExporter,
        publicKey: "pk-test",
        secretKey: "sk-test",
        baseUrl: "http://localhost:1",
        shouldExportSpan: () => true,
        // The batch path is the one the server runs. A forced flush rejects to its caller instead.
        flushAt: 1,
      }),
    ],
  });
  provider.getTracer("ai").startSpan("ai.streamText").end();
  await new Promise((resolve) => setTimeout(resolve, 50));
  await provider.shutdown().catch(() => {});

  expect(errorLog.mock.calls.flat().join(" ")).toContain("Bad Request");
});

it("says nothing below error level", () => {
  const warnLog = jest.spyOn(console, "warn").mockImplementation(() => {});
  const infoLog = jest.spyOn(console, "info").mockImplementation(() => {});
  logOtelErrors();

  diag.warn("a warning");
  diag.info("a note");

  expect(warnLog).not.toHaveBeenCalled();
  expect(infoLog).not.toHaveBeenCalled();
});
