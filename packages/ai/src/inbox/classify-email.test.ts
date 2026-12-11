import { APICallError, RetryError, generateText } from "ai";
import { getInboxClassifierModel } from "../model-router";
import { UNTRUSTED_CONTENT_RULE } from "../policy/untrusted";
import {
  CLASSIFIER_BODY_CHARS,
  CLASSIFIER_HEADER_CHARS,
  CLASSIFIER_TIMEOUT_MS,
  INBOX_CLASSIFIER_SYSTEM,
  classifyInboxEmail,
} from "./classify-email";

jest.mock("ai", () => ({ ...jest.requireActual("ai"), generateText: jest.fn() }));
jest.mock("../model-router", () => ({ getInboxClassifierModel: jest.fn() }));

const mockGenerate = generateText as jest.Mock;
const mockModel = getInboxClassifierModel as jest.Mock;
const route = { model: { modelId: "haiku" }, providerOptions: { anthropic: { effort: "low" } } };
const mail = { from: "hr@acme.com", subject: "Your offer", body: "We are pleased to offer you the role." };

// CLIProxyAPI turns a Claude safety refusal into this 400 (clienterror.ClaudePolicyRefusalMessage).
const proxyRefusalBody = JSON.stringify({ error: { message: "claude refusal (cyber): declined", type: "invalid_request_error" } });

function apiError(statusCode: number, responseBody: string, message = "Bad Request") {
  return new APICallError({ message, url: "https://proxy/v1/messages", requestBodyValues: {}, statusCode, responseBody });
}

function reply(text: string) {
  mockGenerate.mockResolvedValue({ text });
}

describe("classifyInboxEmail", () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    mockGenerate.mockReset();
    mockModel.mockReset().mockReturnValue(route);
    warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => warn.mockRestore());

  it("labels a well-formed reply", async () => {
    reply('{"isJobPipeline": true, "category": "offer", "confidence": "high"}');
    await expect(classifyInboxEmail(mail)).resolves.toEqual({
      kind: "labelled",
      classification: { category: "offer", confidence: "high" },
    });
  });

  it("parses a reply in a code fence or followed by prose", async () => {
    reply('```json\n{"isJobPipeline": false, "category": "recruiter", "confidence": "medium"}\n```');
    await expect(classifyInboxEmail(mail)).resolves.toEqual({
      kind: "labelled",
      classification: { category: "recruiter", confidence: "medium" },
    });
    reply('{"category": "rejection", "confidence": "low"} The email declines the application.');
    await expect(classifyInboxEmail(mail)).resolves.toEqual({
      kind: "labelled",
      classification: { category: "rejection", confidence: "low" },
    });
  });

  it.each([
    ['{"category": "spam", "confidence": "high"}'],
    ['{"category": "offer"}'],
    ['{"category": "offer", "confidence": "certain"}'],
    ["I cannot tell."],
  ])("fails as unparseable on %s", async (text) => {
    reply(text);
    await expect(classifyInboxEmail(mail)).resolves.toEqual({ kind: "failed", reason: "unparseable" });
  });

  it("fails as an error when the call rejects, warning without email text", async () => {
    mockGenerate.mockRejectedValue(new TypeError(`boom ${mail.body}`));
    await expect(classifyInboxEmail(mail)).resolves.toEqual({ kind: "failed", reason: "error" });
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(warn.mock.calls[0]);
    expect(logged).toContain("TypeError");
    expect(logged).not.toContain(mail.body);
    expect(logged).not.toContain(mail.subject);
    expect(logged).not.toContain(mail.from);
  });

  it("fails as unparseable when the proxy answers a refusal with a 400, logging no body", async () => {
    mockGenerate.mockRejectedValue(apiError(400, proxyRefusalBody, "claude refusal (cyber): declined"));
    await expect(classifyInboxEmail(mail)).resolves.toEqual({ kind: "failed", reason: "unparseable" });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("declined");
  });

  it("fails as unparseable when the proxy refusal arrives inside a RetryError", async () => {
    const refusal = apiError(400, proxyRefusalBody, "claude refusal (cyber): declined");
    mockGenerate.mockRejectedValue(
      new RetryError({ message: "Failed after 2 attempts", reason: "maxRetriesExceeded", errors: [apiError(500, "boom"), refusal] }),
    );
    await expect(classifyInboxEmail(mail)).resolves.toEqual({ kind: "failed", reason: "unparseable" });
  });

  it.each([
    ["an unknown model", 400, '{"error":{"type":"not_found_error","message":"model_not_found"}}', "Bad Request"],
    ["exhausted credit", 400, '{"error":{"message":"Your credit balance is too low to access the Anthropic API."}}', "Bad Request"],
    ["a rate limit", 429, '{"error":{"type":"rate_limit_error","message":"claude refusal"}}', "Bad Request"],
    ["a 400 whose body quotes the phrase mid-text", 400, '{"error":{"message":"bad input: ... claude refusal ..."}}', "bad input"],
  ])("fails as an error on %s", async (_, status, body, message) => {
    mockGenerate.mockRejectedValue(apiError(status, body, message));
    await expect(classifyInboxEmail(mail)).resolves.toEqual({ kind: "failed", reason: "error" });
  });

  it("fails as an error when the timeout signal aborts the call", async () => {
    // Jest's fake timers do not drive AbortSignal.timeout, so hand out a signal the test aborts.
    const controller = new AbortController();
    const timeout = jest.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    try {
      mockGenerate.mockImplementation(
        ({ abortSignal }: { abortSignal: AbortSignal }) =>
          new Promise((_, reject) => abortSignal.addEventListener("abort", () => reject(abortSignal.reason))),
      );
      const result = classifyInboxEmail(mail);
      expect(timeout).toHaveBeenCalledWith(CLASSIFIER_TIMEOUT_MS);
      controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
      await expect(result).resolves.toEqual({ kind: "failed", reason: "error" });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(warn.mock.calls[0])).toContain("TimeoutError");
    } finally {
      timeout.mockRestore();
    }
  });

  it("returns no-model without calling the model when no key is set", async () => {
    mockModel.mockReturnValue(null);
    await expect(classifyInboxEmail(mail)).resolves.toEqual({ kind: "no-model" });
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it("sends the system prompt, the call limits and the route's provider options", async () => {
    reply('{"category": "offer", "confidence": "high"}');
    await classifyInboxEmail(mail);
    const call = mockGenerate.mock.calls[0][0];
    expect(call.model).toBe(route.model);
    expect(call.system).toBe(`${INBOX_CLASSIFIER_SYSTEM}\n\n${UNTRUSTED_CONTENT_RULE}`);
    expect(call.experimental_telemetry).toEqual({ isEnabled: false });
    expect(call.maxRetries).toBe(1);
    expect(call.maxOutputTokens).toBe(1024);
    expect(call.abortSignal).toBeInstanceOf(AbortSignal);
    expect(call.providerOptions).toBe(route.providerOptions);
    expect(CLASSIFIER_TIMEOUT_MS).toBe(20_000);
  });

  it("wraps the email in an untrusted tag", async () => {
    reply('{"category": "offer", "confidence": "high"}');
    await classifyInboxEmail(mail);
    const prompt: string = mockGenerate.mock.calls[0][0].prompt;
    expect(prompt).toMatch(/^<untrusted-[0-9a-f]{12} source="email">\n/);
    expect(prompt).toContain(`From: ${mail.from}\nSubject: ${mail.subject}\n\n${mail.body}\n</untrusted-`);
  });

  it("cuts a long body to CLASSIFIER_BODY_CHARS and treats a null from or subject as empty", async () => {
    reply('{"category": "other", "confidence": "high"}');
    const body = "a".repeat(CLASSIFIER_BODY_CHARS) + "z".repeat(10_000 - CLASSIFIER_BODY_CHARS);
    await classifyInboxEmail({ from: null, subject: null, body });
    const prompt: string = mockGenerate.mock.calls[0][0].prompt;
    expect(CLASSIFIER_BODY_CHARS).toBe(4_000);
    expect(prompt).toContain(`From: \nSubject: \n\n${"a".repeat(CLASSIFIER_BODY_CHARS)}\n</untrusted-`);
    expect(prompt).not.toContain("z");
  });

  it("cuts a 50,000-character from and subject to CLASSIFIER_HEADER_CHARS, well formed", async () => {
    reply('{"category": "other", "confidence": "high"}');
    // An emoji straddles the cut, so a plain slice would leave a lone surrogate.
    const long = "s".repeat(CLASSIFIER_HEADER_CHARS - 1) + "\u{1F600}" + "x".repeat(50_000);
    await classifyInboxEmail({ from: long, subject: long, body: "hi" });
    const prompt: string = mockGenerate.mock.calls[0][0].prompt;
    const from = /\nFrom: (.*)\n/.exec(prompt)![1]!;
    const subject = /\nSubject: (.*)\n/.exec(prompt)![1]!;
    expect(CLASSIFIER_HEADER_CHARS).toBe(1_000);
    for (const value of [from, subject]) {
      expect(value.length).toBeLessThanOrEqual(1_000);
      expect(value).not.toContain("x");
    }
    expect(prompt.isWellFormed()).toBe(true);
    expect(prompt).toMatch(/^<untrusted-[0-9a-f]{12} source="email">\n/);
  });

  it("repairs an emoji the cut splits in half", async () => {
    reply('{"category": "other", "confidence": "high"}');
    const body = "a".repeat(CLASSIFIER_BODY_CHARS - 1) + "\u{1F600}" + "tail";
    expect(body.slice(0, CLASSIFIER_BODY_CHARS).isWellFormed()).toBe(false);
    await classifyInboxEmail({ ...mail, body });
    const prompt: string = mockGenerate.mock.calls[0][0].prompt;
    expect(prompt.isWellFormed()).toBe(true);
  });

  it("keeps the measured system prompt wording", () => {
    const lines = INBOX_CLASSIFIER_SYSTEM.split("\n");
    expect(lines[0]).toBe(
      "You classify one email from a job seeker's inbox by what it means for this recipient's own job search.",
    );
    expect(lines.at(-1)).toBe(
      'Judge what the email does, not which words it uses. Reply with only JSON: {"isJobPipeline": <true if it is about this person\'s own application or candidacy at a specific employer>, "category": "<one category>", "confidence": "low|medium|high"}',
    );
    expect(lines).toHaveLength(10);
  });
});
