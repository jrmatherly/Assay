/**
 * The chat's inbox tools, driven through the real orchestrator with a mock model, the way
 * orchestrator-approval.test.ts does.
 */
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { createOrchestratorStream } from "./orchestrator";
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
