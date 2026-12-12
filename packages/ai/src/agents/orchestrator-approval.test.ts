/**
 * applyJob, submitAnswers, createAlert and updateApplicationStage run only after the user presses
 * Approve. Before this, "requires user approval" was text in the tool description: a model talked
 * into the call (by a job posting or an email the user asked about) ran it at once.
 *
 * Each case drives the real orchestrator the way the chat does: one turn whose model calls the
 * tool, its UI message as the browser holds it, the user's answer set as useChat's
 * addToolApprovalResponse sets it, then that history back through convertToModelMessages, as
 * POST /api/ai/chat does.
 */
import {
  InvalidToolApprovalSignatureError,
  convertToModelMessages,
  readUIMessageStream,
  type UIMessage,
} from "ai";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { createOrchestratorStream } from "./orchestrator";
import { applyJobTool, createAlertTool, submitAnswersTool, updateApplicationStageTool } from "../tools";

jest.mock("../credits", () => ({ recordChatUsage: jest.fn(async () => 0) }));
jest.mock("../prompts", () => ({
  getOrchestratorPrompt: async () => ({ text: "You are Hust.", langfusePrompt: null }),
}));

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

const TOOLS = {
  applyJob: { tool: applyJobTool, input: { jobId: 42 } },
  submitAnswers: {
    tool: submitAnswersTool,
    input: { applicationId: 7, answers: [{ questionId: "0", answer: "Yes" }] },
  },
  createAlert: { tool: createAlertTool, input: { frequency: "daily", keywords: ["rust"] } },
  updateApplicationStage: { tool: updateApplicationStageTool, input: { applicationId: 1, stage: "offer" } },
} as const;

/** A model that calls `toolName` with `input` once. */
function calling(toolName: string, input: unknown): MockLanguageModelV3 {
  return new MockLanguageModelV3({
    doStream: async () => ({
      stream: convertArrayToReadableStream([
        { type: "tool-call", toolCallId: "call-1", toolName, input: JSON.stringify(input) },
        { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage },
      ]),
    }),
  });
}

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

const userMessage: UIMessage = {
  id: "u1",
  role: "user",
  parts: [{ type: "text", text: "Apply to that job" }],
};

/** Runs one turn and returns the assistant message the browser would hold, plus the stream's errors. */
async function turn(model: MockLanguageModelV3, history: UIMessage[]) {
  const result = await createOrchestratorStream({
    model,
    messages: await convertToModelMessages(history),
    userId: "user-1",
    isSubscribed: true,
  });
  const errors: unknown[] = [];
  const last = history.at(-1);
  let message: UIMessage | undefined;
  for await (const m of readUIMessageStream({
    message: last?.role === "assistant" ? last : undefined,
    stream: result.toUIMessageStream({ onError: (e) => (errors.push(e), "error") }),
  })) {
    message = m;
  }
  return { message: message!, errors };
}

type ToolPart = { type: string; state: string; input: Record<string, unknown>; approval?: Record<string, unknown> };

function toolPart(message: UIMessage): ToolPart {
  return message.parts.find((p) => p.type.startsWith("tool-")) as unknown as ToolPart;
}

/** The assistant message after the user's answer, as addToolApprovalResponse leaves it. */
function answered(message: UIMessage, approved: boolean, edit?: (part: ToolPart) => void): UIMessage {
  // Through JSON, as the browser sends it (structuredClone makes objects of another realm in Jest).
  const copy = JSON.parse(JSON.stringify(message)) as UIMessage;
  const part = toolPart(copy);
  part.state = "approval-responded";
  part.approval = { ...part.approval, approved };
  edit?.(part);
  return copy;
}

const savedSecret = process.env.BETTER_AUTH_SECRET;

beforeEach(() => {
  process.env.BETTER_AUTH_SECRET = "test-secret-at-least-32-characters-long";
  for (const { tool } of Object.values(TOOLS)) {
    jest.spyOn(tool, "execute").mockResolvedValue({ ok: true } as never);
  }
});

afterEach(() => {
  jest.restoreAllMocks();
  if (savedSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
  else process.env.BETTER_AUTH_SECRET = savedSecret;
});

describe("chat tools that need the user's approval", () => {
  it.each(Object.keys(TOOLS) as (keyof typeof TOOLS)[])("%s stops at a signed approval request without running", async (name) => {
    const { message } = await turn(calling(name, TOOLS[name].input), [userMessage]);

    const part = toolPart(message);
    expect(part.type).toBe(`tool-${name}`);
    expect(part.state).toBe("approval-requested");
    expect(part.approval).toEqual({ id: expect.any(String), signature: expect.any(String) });
    expect(TOOLS[name].tool.execute).not.toHaveBeenCalled();
  });

  it("still stops at the approval request with no secret to sign it", async () => {
    delete process.env.BETTER_AUTH_SECRET;
    const { message } = await turn(calling("applyJob", { jobId: 42 }), [userMessage]);

    expect(toolPart(message).state).toBe("approval-requested");
    expect(toolPart(message).approval).not.toHaveProperty("signature");
    expect(applyJobTool.execute).not.toHaveBeenCalled();
  });

  it("runs the tool once with the model's input and the session user after Approve", async () => {
    const { message } = await turn(calling("applyJob", { jobId: 42 }), [userMessage]);
    const model = answering("Application started.");

    const next = await turn(model, [userMessage, answered(message, true)]);

    expect(applyJobTool.execute).toHaveBeenCalledTimes(1);
    expect(jest.mocked(applyJobTool.execute!).mock.calls[0]![0]).toEqual({ jobId: 42, userId: "user-1" });
    expect(toolPart(next.message).state).toBe("output-available");
    expect(model.doStreamCalls).toHaveLength(1);
  });

  it("never runs the tool after Deny, and tells the model it was denied", async () => {
    const { message } = await turn(calling("createAlert", TOOLS.createAlert.input), [userMessage]);
    const model = answering("Okay, no alert.");

    const next = await turn(model, [userMessage, answered(message, false)]);

    expect(createAlertTool.execute).not.toHaveBeenCalled();
    expect(toolPart(next.message).state).toBe("output-denied");
    expect(JSON.stringify(model.doStreamCalls[0]!.prompt)).toContain("execution-denied");
  });

  // Owner's rule: nothing moves an application's stage without the user's click.
  it("moves an application's stage once after Approve, and never after Deny", async () => {
    const input = TOOLS.updateApplicationStage.input;
    const { message } = await turn(calling("updateApplicationStage", input), [userMessage]);

    await turn(answering("Not moved."), [userMessage, answered(message, false)]);
    expect(updateApplicationStageTool.execute).not.toHaveBeenCalled();

    const next = await turn(answering("Moved."), [userMessage, answered(message, true)]);
    expect(updateApplicationStageTool.execute).toHaveBeenCalledTimes(1);
    expect(jest.mocked(updateApplicationStageTool.execute!).mock.calls[0]![0]).toEqual({ ...input, userId: "user-1" });
    expect(toolPart(next.message).state).toBe("output-available");
  });

  // Why POST /api/ai/chat charges an approval continuation like any message: the SDK checks
  // the signature of an approval only. A denial the client made up still gets a model turn.
  it("does not check a denial's signature, so a made-up denial still reaches the model", async () => {
    const { message } = await turn(calling("applyJob", { jobId: 42 }), [userMessage]);
    const model = answering("Okay.");

    const forged = answered(message, false, (p) => {
      p.approval = { id: "made-up", approved: false };
    });
    await turn(model, [userMessage, forged]);

    expect(applyJobTool.execute).not.toHaveBeenCalled();
    expect(model.doStreamCalls).toHaveLength(1);
  });

  it.each([
    ["changed input", (p: ToolPart) => (p.input.jobId = 43)],
    ["no signature", (p: ToolPart) => delete p.approval!.signature],
    ["a signature for another call", (p: ToolPart) => (p.approval!.signature = "AAAA")],
  ])("refuses an approval with %s before any tool or model call", async (_label, tamper) => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    const { message } = await turn(calling("applyJob", { jobId: 42 }), [userMessage]);
    const model = answering("should not run");

    const next = await turn(model, [userMessage, answered(message, true, tamper)]);

    expect(next.errors).toHaveLength(1);
    expect(InvalidToolApprovalSignatureError.isInstance(next.errors[0])).toBe(true);
    expect(applyJobTool.execute).not.toHaveBeenCalled();
    expect(model.doStreamCalls).toHaveLength(0);
  });
});
