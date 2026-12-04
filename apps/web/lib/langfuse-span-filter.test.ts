/**
 * Langfuse gets the AI SDK's spans and nothing else. Next.js request spans carry the path and
 * query string (a chat deep link, an invitation token) and its fetch spans the outgoing URL.
 *
 * The AI SDK spans here come from the real generateText with a mock model, run through the real
 * LangfuseSpanProcessor into an in-memory exporter, so no request leaves the test.
 */
import { trace } from "@opentelemetry/api";
import { tracing } from "@opentelemetry/sdk-node";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { generateText, stepCountIs, tool } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";
import { shouldExportAiSpan } from "./langfuse-span-filter";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

let exporter: InstanceType<typeof tracing.InMemorySpanExporter>;
let provider: InstanceType<typeof tracing.BasicTracerProvider>;

beforeEach(() => {
  exporter = new tracing.InMemorySpanExporter();
  provider = new tracing.BasicTracerProvider({
    spanProcessors: [
      new LangfuseSpanProcessor({
        exporter,
        exportMode: "immediate",
        publicKey: "pk-test",
        secretKey: "sk-test",
        baseUrl: "http://localhost:1",
        shouldExportSpan: shouldExportAiSpan,
      }),
    ],
  });
  trace.setGlobalTracerProvider(provider);
});

afterEach(async () => {
  await provider.shutdown();
  trace.disable();
});

async function runChatWithTool() {
  let call = 0;
  const model = new MockLanguageModelV3({
    doGenerate: async () =>
      call++ === 0
        ? {
            content: [{ type: "tool-call", toolCallId: "c1", toolName: "getUserProfile", input: "{}" }],
            finishReason: { unified: "tool-calls", raw: undefined },
            usage,
            warnings: [],
          }
        : {
            content: [{ type: "text", text: "Hello Ada" }],
            finishReason: { unified: "stop", raw: undefined },
            usage,
            warnings: [],
          },
  });
  await generateText({
    model,
    prompt: "Who am I?",
    stopWhen: stepCountIs(3),
    tools: {
      getUserProfile: tool({ inputSchema: z.object({}), execute: async () => ({ found: true, name: "Ada" }) }),
    },
    experimental_telemetry: { isEnabled: true, functionId: "orchestrator-chat" },
  });
}

function nextRequestSpans() {
  // Shaped like next/dist/server/base-server.js (handleRequest) and lib/patch-fetch.js (fetch).
  const next = trace.getTracer("next.js", "16.4.6");
  next.startSpan("GET", { attributes: { "http.method": "GET", "http.target": "/dashboard?m=secret" } }).end();
  next.startSpan("fetch POST https://api.example.com/v1/messages", {
    attributes: { "http.url": "https://api.example.com/v1/messages", "http.method": "POST" },
  }).end();
}

async function exported() {
  await provider.forceFlush();
  return exporter.getFinishedSpans();
}

describe("shouldExportAiSpan with the Langfuse span processor", () => {
  it("exports the AI SDK's spans, the tool call included", async () => {
    await runChatWithTool();
    const spans = await exported();
    const names = spans.map((s) => s.name);
    expect(names).toEqual(expect.arrayContaining(["ai.generateText", "ai.generateText.doGenerate", "ai.toolCall"]));
    expect(spans.every((s) => s.instrumentationScope.name === "ai")).toBe(true);
  });

  it("drops Next.js request and fetch spans", async () => {
    nextRequestSpans();
    await runChatWithTool();
    const spans = await exported();
    expect(spans.length).toBeGreaterThan(0);
    expect(spans.filter((s) => s.instrumentationScope.name === "next.js")).toEqual([]);
    expect(JSON.stringify(spans.map((s) => s.attributes))).not.toContain("m=secret");
  });
});
