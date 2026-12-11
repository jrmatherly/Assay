import { MockLanguageModelV3 } from "ai/test";

// Platform OpenRouter configured: record how each model is created.
const chatCalls: Array<{ modelId: string; settings?: unknown }> = [];
jest.mock("@openrouter/ai-sdk-provider", () => ({
  createOpenRouter: () => ({
    chat: (modelId: string, settings?: unknown) => {
      chatCalls.push({ modelId, settings });
      return new MockLanguageModelV3({ modelId });
    },
  }),
}));

describe("platform models via OpenRouter", () => {
  beforeAll(() => {
    process.env.OPENROUTER_API_KEY = "test-key";
  });

  afterAll(() => {
    delete process.env.OPENROUTER_API_KEY;
  });

  it("routes the free fallback only to providers that keep no prompt data", async () => {
    const { getModelForUser } = await import("./model-router");
    chatCalls.length = 0;

    const model = getModelForUser({ subscriptionStatus: "free", preferences: null }) as {
      modelId: string;
    };

    expect(model.modelId).toBe("anthropic/claude-sonnet-5.5");
    expect(chatCalls).toEqual([
      { modelId: "anthropic/claude-sonnet-5.5", settings: undefined },
      {
        modelId: "openrouter/free",
        settings: { provider: { data_collection: "deny", require_parameters: true } },
      },
    ]);
  });
});

describe("getInboxClassifierModel via OpenRouter", () => {
  const saved = process.env.ANTHROPIC_API_KEY;

  beforeAll(() => {
    process.env.OPENROUTER_API_KEY = "test-key";
    delete process.env.ANTHROPIC_API_KEY;
  });

  afterAll(() => {
    delete process.env.OPENROUTER_API_KEY;
    if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  });

  it("only OPENROUTER_API_KEY set → Haiku 5.5 on OpenRouter, low reasoning effort, no free fallback", async () => {
    const { getInboxClassifierModel } = await import("./model-router");
    chatCalls.length = 0;

    const route = getInboxClassifierModel();

    expect((route?.model as unknown as { modelId: string }).modelId).toBe("anthropic/claude-haiku-5.5");
    expect(route?.providerOptions).toEqual({ openrouter: { reasoning: { effort: "low" } } });
    expect(chatCalls).toEqual([{ modelId: "anthropic/claude-haiku-5.5", settings: undefined }]);
  });
});
