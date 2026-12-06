import { generateObject } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";
import { recordChatUsage } from "./credits";
import { toolModelForTurn } from "./tool-model";

jest.mock("./credits", () => ({ recordChatUsage: jest.fn(async () => 0) }));

const usage = {
  inputTokens: { total: 3000, noCache: 3000, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 700, text: 700, reasoning: 0 },
};

function answeringJson(): MockLanguageModelV3 {
  return new MockLanguageModelV3({
    doGenerate: async ({ abortSignal }) => {
      abortSignal?.throwIfAborted();
      return {
        content: [{ type: "text", text: JSON.stringify({ ok: true }) }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      };
    },
  });
}

const generate = (model: Parameters<typeof generateObject>[0]["model"]) =>
  generateObject({ model, schema: z.object({ ok: z.boolean() }), prompt: "x", maxRetries: 0 });

const meter = { userId: "user-1", modelKey: "hust:anthropic/claude-sonnet-5.5" };

beforeEach(() => jest.mocked(recordChatUsage).mockClear());

describe("toolModelForTurn", () => {
  it("bills each tool model call on the model served", async () => {
    await generate(toolModelForTurn(answeringJson(), { meter: { ...meter, fallbackState: { usedFallback: false } } }));
    await generate(toolModelForTurn(answeringJson(), { meter }));

    expect(recordChatUsage).toHaveBeenCalledTimes(2);
    expect(recordChatUsage).toHaveBeenCalledWith({ ...meter, inputTokens: 3000, outputTokens: 700 });
  });

  it("bills nothing without a meter (BYOK, or payments off)", async () => {
    await generate(toolModelForTurn(answeringJson(), {}));
    expect(recordChatUsage).not.toHaveBeenCalled();
  });

  it("bills nothing when a free fallback model answered", async () => {
    await generate(toolModelForTurn(answeringJson(), { meter: { ...meter, fallbackState: { usedFallback: true } } }));
    expect(recordChatUsage).not.toHaveBeenCalled();
  });

  it("still returns the answer when billing fails", async () => {
    jest.mocked(recordChatUsage).mockRejectedValueOnce(new Error("db down"));
    jest.spyOn(console, "error").mockImplementation(() => {});
    const { object } = await generate(toolModelForTurn(answeringJson(), { meter }));
    expect(object).toEqual({ ok: true });
  });

  it("cancels a tool model call when the turn is stopped", async () => {
    const turn = new AbortController();
    turn.abort();
    const model = answeringJson();

    await expect(generate(toolModelForTurn(model, { meter, abortSignal: turn.signal }))).rejects.toThrow();
    expect(model.doGenerateCalls[0]?.abortSignal?.aborted).toBe(true);
    expect(recordChatUsage).not.toHaveBeenCalled();
  });
});
