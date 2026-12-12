/**
 * The chat's inbox tools, driven through the real orchestrator with a mock model, the way
 * orchestrator-approval.test.ts does.
 */
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { createOrchestratorStream, INBOX_WITHHELD_RESULT } from "./orchestrator";
import { getInboxThreadsTool, getInboxThreadTool } from "../tools";
import { INBOX_TOOL_NAMES } from "../inbox/tool-names";

jest.mock("../credits", () => ({ recordChatUsage: jest.fn(async () => 0) }));
jest.mock("../prompts", () => ({
  getOrchestratorPrompt: async () => ({ text: "You are Hust.", langfusePrompt: null }),
}));

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

function answering(text: string): MockLanguageModelV3 {
  return new MockLanguageModelV3({
    doStream: async () => ({
      stream: convertArrayToReadableStream([
        { type: "text-start", id: "t" },
        { type: "text-delta", id: "t", delta: text },
        { type: "text-end", id: "t" },
        { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
      ]),
    }),
  });
}

describe("the orchestrator's inbox tools", () => {
  // The Langfuse span processor withholds a trace by these names, so a new inbox tool must join the list.
  it("are exactly INBOX_TOOL_NAMES", async () => {
    const model = answering("Hi.");
    const result = await createOrchestratorStream({
      model,
      messages: [{ role: "user", content: "Hi" }],
      userId: "user-1",
      isSubscribed: true,
    });
    await result.consumeStream();

    const names = (model.doStreamCalls[0]!.tools ?? []).map((t) => t.name).filter((n) => /inbox/i.test(n));
    expect(names.sort()).toEqual([...INBOX_TOOL_NAMES].sort());
  });
});

describe("the inbox tools while the free fallback answers", () => {
  afterEach(() => jest.restoreAllMocks());

  /** A model that calls `toolName` once, then answers. */
  function calling(toolName: string, input: unknown): MockLanguageModelV3 {
    return new MockLanguageModelV3({
      doStream: [
        {
          stream: convertArrayToReadableStream([
            { type: "tool-call", toolCallId: "call-1", toolName, input: JSON.stringify(input) },
            { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage },
          ]),
        },
        {
          stream: convertArrayToReadableStream([
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: "Done." },
            { type: "text-end", id: "t" },
            { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
          ]),
        },
      ],
    });
  }

  const cases = [
    { name: "getInboxThreads", tool: getInboxThreadsTool, input: {} },
    { name: "getInboxThread", tool: getInboxThreadTool, input: { threadKey: "msg-1" } },
  ] as const;

  async function run(name: string, input: unknown, usedFallback: boolean) {
    const result = await createOrchestratorStream({
      model: calling(name, input),
      messages: [{ role: "user", content: "Read my mail" }],
      userId: "user-1",
      isSubscribed: true,
      fallbackState: { usedFallback },
    });
    const steps = await result.steps;
    return steps[0]!.toolResults[0]?.output;
  }

  it.each(cases)("$name refuses without reading the inbox", async ({ name, tool, input }) => {
    const execute = jest.spyOn(tool, "execute" as never).mockResolvedValue({ connected: true } as never);
    expect(await run(name, input, true)).toEqual(INBOX_WITHHELD_RESULT);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each(cases)("$name reads the inbox while the paid model answers", async ({ name, tool, input }) => {
    const execute = jest.spyOn(tool, "execute" as never).mockResolvedValue({ connected: true } as never);
    expect(await run(name, input, false)).toEqual({ connected: true });
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
