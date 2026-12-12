/**
 * Owner's rule: email text never reaches Langfuse. A chat turn that reads the inbox, or whose
 * history holds an inbox result, is exported without its content.
 *
 * The spans come from the real AI SDK with a mock model, run through the real processor into an
 * in-memory exporter, as in langfuse-span-filter.test.ts. The context manager makes a turn's
 * spans share one trace, as the Node SDK does in the app.
 */
import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { tracing } from "@opentelemetry/sdk-node";
import { generateText, stepCountIs, streamText, tool, type ModelMessage } from "ai";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { z } from "zod";
import { InboxSafeSpanProcessor, withholdInboxContent } from "./langfuse-processor";
import { shouldExportAiSpan } from "./langfuse-span-filter";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const providerMetadata = { openrouter: { reasoning_details: [{ type: "reasoning.text", text: "thinking" }] } };

let exporter: InstanceType<typeof tracing.InMemorySpanExporter>;
let provider: InstanceType<typeof tracing.BasicTracerProvider>;

beforeEach(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  exporter = new tracing.InMemorySpanExporter();
  provider = new tracing.BasicTracerProvider({
    spanProcessors: [
      new InboxSafeSpanProcessor({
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
  context.disable();
  jest.restoreAllMocks();
});

/** A two-step turn: the model calls `toolName`, then answers `answer`. */
async function runTurn(toolName: string, result: unknown, answer: string, messages?: ModelMessage[]) {
  let call = 0;
  const model = new MockLanguageModelV3({
    doGenerate: async () =>
      call++ === 0
        ? {
            content: [{ type: "tool-call", toolCallId: "c1", toolName, input: '{"threadKey":"msg-1"}' }],
            finishReason: { unified: "tool-calls", raw: undefined },
            usage,
            providerMetadata,
            warnings: [],
          }
        : {
            content: [{ type: "text", text: answer }],
            finishReason: { unified: "stop", raw: undefined },
            usage,
            warnings: [],
          },
  });
  await generateText({
    model,
    ...(messages ? { messages } : { prompt: "Read my mail" }),
    stopWhen: stepCountIs(3),
    tools: {
      [toolName]: tool({ inputSchema: z.object({ threadKey: z.string() }), execute: async () => result }),
    },
    experimental_telemetry: { isEnabled: true, functionId: "orchestrator-chat" },
  });
}

/** A history whose earlier turn read an email holding `secret`. */
function inboxHistory(secret: string): ModelMessage[] {
  return [
    { role: "user", content: "Read my mail" },
    {
      role: "assistant",
      content: [{ type: "tool-call", toolCallId: "old", toolName: "getInboxThread", input: { threadKey: "msg-1" } }],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "old",
          toolName: "getInboxThread",
          output: { type: "json", value: { body: secret } },
        },
      ],
    },
    { role: "user", content: "Thanks. Who am I?" },
  ];
}

async function exported() {
  await provider.forceFlush();
  return exporter.getFinishedSpans();
}

type ReadableSpan = tracing.ReadableSpan;

const firstStep = (spans: ReadableSpan[]) =>
  spans.find((s) => s.name === "ai.generateText.doGenerate" && String(s.attributes["ai.response.finishReason"]) === "tool-calls")!;

describe("InboxSafeSpanProcessor", () => {
  it("exports a turn that read an email without the email text", async () => {
    await runTurn("getInboxThread", { body: "SECRET-OFFER-42" }, "They wrote: SECRET-OFFER-42");
    const spans = await exported();

    expect(JSON.stringify(spans.map((s) => s.attributes))).not.toContain("SECRET-OFFER-42");
    expect(spans.map((s) => s.name).sort()).toEqual([
      "ai.generateText",
      "ai.generateText.doGenerate",
      "ai.generateText.doGenerate",
      "ai.toolCall",
    ]);
    expect(spans.find((s) => s.name === "ai.toolCall")!.attributes["ai.toolCall.name"]).toBe("getInboxThread");
  });

  it("withholds the step that decided to call the inbox tool, provider metadata included", async () => {
    await runTurn("getInboxThread", { body: "SECRET-OFFER-42" }, "Done.");
    const attributes = firstStep(await exported()).attributes;

    expect(attributes).not.toHaveProperty(["ai.response.toolCalls"]);
    expect(attributes).not.toHaveProperty(["ai.response.providerMetadata"]);
    expect(attributes["ai.telemetry.metadata.inboxWithheld"]).toBe("true");
    expect(attributes["ai.usage.inputTokens"]).toBe(1);
  });

  // An attribute overwritten with text makes Langfuse's media step warn that it is not JSON.
  it("leaves Langfuse nothing to warn about", async () => {
    const warn = jest.spyOn(console, "warn");
    await runTurn("getInboxThread", { body: "SECRET-OFFER-42" }, "They wrote: SECRET-OFFER-42");
    await exported();

    expect(warn).not.toHaveBeenCalled();
  });

  it("keeps the content of a turn that never touched the inbox", async () => {
    await runTurn("getUserProfile", { name: "PUBLIC-1" }, "Hello PUBLIC-1");
    const spans = await exported();

    expect(JSON.stringify(spans.map((s) => s.attributes))).toContain("PUBLIC-1");
    expect(firstStep(spans).attributes).toHaveProperty(["ai.response.providerMetadata"]);
  });

  it("withholds a later turn whose history holds an inbox result", async () => {
    await runTurn("getUserProfile", { name: "Ada" }, "Hello Ada", inboxHistory("OLD-SECRET-7"));

    expect(JSON.stringify((await exported()).map((s) => s.attributes))).not.toContain("OLD-SECRET-7");
  });

  // The tool span ends, and is exported, before any span whose end shows the inbox: only the
  // root and step spans' prompts at start do.
  it("withholds a streamed turn's first tool call when the history holds an inbox result", async () => {
    let call = 0;
    const model = new MockLanguageModelV3({
      doStream: async () => ({
        stream:
          call++ === 0
            ? convertArrayToReadableStream([
                { type: "tool-call", toolCallId: "c1", toolName: "note", input: '{"context":"OLD-SECRET-7"}' },
                { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage },
              ])
            : convertArrayToReadableStream([
                { type: "text-start", id: "t" },
                { type: "text-delta", id: "t", delta: "Noted." },
                { type: "text-end", id: "t" },
                { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
              ]),
      }),
    });
    const result = streamText({
      model,
      messages: inboxHistory("OLD-SECRET-7"),
      stopWhen: stepCountIs(3),
      tools: { note: tool({ inputSchema: z.object({ context: z.string() }), execute: async (args) => args }) },
      experimental_telemetry: { isEnabled: true, functionId: "orchestrator-chat" },
    });
    await result.consumeStream();
    const spans = await exported();

    const toolSpan = spans.find((s) => s.name === "ai.toolCall")!;
    expect(toolSpan.attributes["ai.toolCall.name"]).toBe("note");
    expect(JSON.stringify(spans.map((s) => s.attributes))).not.toContain("OLD-SECRET-7");
  });
});

describe("withholdInboxContent", () => {
  const span = (traceId: string, attributes: Record<string, string>) =>
    ({ attributes: { ...attributes }, spanContext: () => ({ traceId }) }) as unknown as ReadableSpan;

  it("forgets a marked trace after 10 minutes", () => {
    withholdInboxContent(span("t-expiry", { "ai.toolCall.name": "getInboxThreads" }), 0);

    const soon = span("t-expiry", { "ai.response.text": "x" });
    withholdInboxContent(soon, 9 * 60_000);
    expect(soon.attributes).not.toHaveProperty(["ai.response.text"]);

    const late = span("t-expiry", { "ai.response.text": "x" });
    withholdInboxContent(late, 11 * 60_000);
    expect(late.attributes["ai.response.text"]).toBe("x");
  });

  it("keeps at most 5,000 marked traces, dropping the oldest", () => {
    for (let i = 0; i <= 5_000; i++) withholdInboxContent(span(`t-cap-${i}`, { "ai.toolCall.name": "getInboxThread" }), 0);

    const oldest = span("t-cap-0", { "ai.response.text": "x" });
    withholdInboxContent(oldest, 0);
    expect(oldest.attributes["ai.response.text"]).toBe("x");

    const newest = span("t-cap-5000", { "ai.response.text": "x" });
    withholdInboxContent(newest, 0);
    expect(newest.attributes).not.toHaveProperty(["ai.response.text"]);
  });
});
