import { generateObject } from "ai";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { z } from "zod";
import { recordChatUsage } from "../credits";
import { checkCoverLetterLimit, checkEvaluationLimit } from "../rate-limit";
import { batchEvaluateTool, draftCoverLetterTool, evaluateJobTool } from "../tools";
import { createOrchestratorStream } from "./orchestrator";

jest.mock("../credits", () => ({ recordChatUsage: jest.fn(async () => 0) }));
jest.mock("../prompts", () => ({
  getOrchestratorPrompt: async () => ({ text: "You are Hust.", langfusePrompt: null }),
}));
jest.mock("../rate-limit", () => ({
  checkSearchLimit: jest.fn(async () => ({ allowed: true, remaining: 4 })),
  checkCoverLetterLimit: jest.fn(async () => ({ allowed: true, remaining: 0 })),
  checkEvaluationLimit: jest.fn(async () => ({ allowed: true, remaining: 9 })),
}));

const usage = {
  inputTokens: { total: 1000, noCache: 1000, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 500, text: 500, reasoning: 0 },
};

/** Step 1 calls `toolName` with `input`; step 2 answers. `doGenerate` serves the tool's own call. */
function callingTool(toolName: string, input: unknown): MockLanguageModelV3 {
  let step = 0;
  return new MockLanguageModelV3({
    doStream: async () => {
      step += 1;
      const parts =
        step === 1
          ? [
              { type: "tool-call", toolCallId: "call-1", toolName, input: JSON.stringify(input) },
              { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage },
            ]
          : [
              { type: "text-start", id: "t" },
              { type: "text-delta", id: "t", delta: "Done." },
              { type: "text-end", id: "t" },
              { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
            ];
      return { stream: convertArrayToReadableStream(parts as never[]) };
    },
    doGenerate: async () => ({
      content: [{ type: "text", text: JSON.stringify({ ok: true }) }],
      finishReason: { unified: "stop", raw: "stop" },
      usage,
      warnings: [],
    }),
  });
}

async function runTurn(model: MockLanguageModelV3, opts: { isSubscribed: boolean; meterCredits?: boolean }) {
  const result = await createOrchestratorStream({
    model,
    messages: [{ role: "user", content: "go" }],
    userId: "user-1",
    modelKey: "hust:anthropic/claude-sonnet-5.5",
    fallbackState: { usedFallback: false },
    ...opts,
  });
  await result.consumeStream();
  await new Promise((r) => setTimeout(r, 0));
  const steps = await result.steps;
  return steps[0]!.toolResults[0]?.output as Record<string, unknown>;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe("tool model calls", () => {
  it("bills a tool's own model call besides the chat steps", async () => {
    jest.spyOn(evaluateJobTool, "execute").mockImplementation(async (input: any) => {
      await generateObject({ model: input.model, schema: z.object({ ok: z.boolean() }), prompt: "x" });
      return { evaluated: false, jobId: 7, error: "stub" };
    });

    await runTurn(callingTool("evaluateJob", { jobId: 7 }), { isSubscribed: true, meterCredits: true });

    expect(recordChatUsage).toHaveBeenCalledTimes(2);
    expect(recordChatUsage).toHaveBeenNthCalledWith(1, {
      userId: "user-1",
      modelKey: "hust:anthropic/claude-sonnet-5.5",
      inputTokens: 1000,
      outputTokens: 500,
    });
    expect(recordChatUsage).toHaveBeenLastCalledWith(expect.objectContaining({ inputTokens: 2000, outputTokens: 1000 }));
  });

  it("bills no tool call when the chat is not metered", async () => {
    jest.spyOn(evaluateJobTool, "execute").mockImplementation(async (input: any) => {
      await generateObject({ model: input.model, schema: z.object({ ok: z.boolean() }), prompt: "x" });
      return { evaluated: false, jobId: 7, error: "stub" };
    });

    await runTurn(callingTool("evaluateJob", { jobId: 7 }), { isSubscribed: true, meterCredits: false });

    expect(recordChatUsage).not.toHaveBeenCalled();
  });
});

describe("free-tier tool limits", () => {
  it("refuses an evaluation past the daily limit", async () => {
    jest.mocked(checkEvaluationLimit).mockResolvedValueOnce({ allowed: false, remaining: 0 });
    const execute = jest.spyOn(evaluateJobTool, "execute");

    const output = await runTurn(callingTool("evaluateJob", { jobId: 7 }), { isSubscribed: false });

    expect(execute).not.toHaveBeenCalled();
    expect(output).toMatchObject({ evaluated: false, limitType: "evaluations", requiresUpgrade: true });
  });

  it("counts each job of a batch and evaluates only those within the limit", async () => {
    jest
      .mocked(checkEvaluationLimit)
      .mockResolvedValueOnce({ allowed: true, remaining: 1 })
      .mockResolvedValueOnce({ allowed: true, remaining: 0 })
      .mockResolvedValue({ allowed: false, remaining: 0 });
    const execute = jest
      .spyOn(batchEvaluateTool, "execute")
      .mockImplementation(async (input: any) => ({ evaluated: true, jobIds: input.jobIds }) as any);

    const output = await runTurn(callingTool("batchEvaluate", { jobIds: [1, 2, 3, 4, 5, 6, 7] }), { isSubscribed: false });

    expect(checkEvaluationLimit).toHaveBeenCalledTimes(3);
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ jobIds: [1, 2] }), expect.anything());
    expect(output).toMatchObject({ evaluated: true, skippedOverCap: 2, skippedOverLimit: 3, limitType: "evaluations" });
    expect(output.limitNote).toMatch(/evaluation limit/);
    expect(output).not.toHaveProperty("error");
  });

  it("refuses a batch when no evaluation is left", async () => {
    jest.mocked(checkEvaluationLimit).mockResolvedValue({ allowed: false, remaining: 0 });
    const execute = jest.spyOn(batchEvaluateTool, "execute");

    const output = await runTurn(callingTool("batchEvaluate", { jobIds: [1, 2] }), { isSubscribed: false });

    expect(execute).not.toHaveBeenCalled();
    expect(output).toMatchObject({ evaluated: false, limitType: "evaluations", requiresUpgrade: true });
  });

  it("does not count evaluations for paid access", async () => {
    jest.spyOn(evaluateJobTool, "execute").mockResolvedValue({ evaluated: false, jobId: 7, error: "stub" });

    await runTurn(callingTool("evaluateJob", { jobId: 7 }), { isSubscribed: true });

    expect(checkEvaluationLimit).not.toHaveBeenCalled();
  });

  it("puts draftCoverLetter under the weekly cover-letter limit", async () => {
    jest.mocked(checkCoverLetterLimit).mockResolvedValueOnce({ allowed: false, remaining: 0 });
    const execute = jest.spyOn(draftCoverLetterTool, "execute");

    const output = await runTurn(callingTool("draftCoverLetter", { jobId: 7 }), { isSubscribed: false });

    expect(execute).not.toHaveBeenCalled();
    expect(output).toMatchObject({ limitType: "coverLetters", requiresUpgrade: true });
  });
});
