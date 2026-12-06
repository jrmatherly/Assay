/**
 * A prompt handed to ChatPanel (Evaluate again, Cover Letter, ?m=) is consumed once and then
 * cleared from the chat context. Before, the panel remembered the last prompt it consumed and
 * the context never cleared it, so a second "Evaluate again" on the same job sent nothing.
 *
 * renderToStaticMarkup keeps no state between renders and runs no effects, so this file keeps
 * refs across renders by call order and runs the prompt effect (the only one whose deps hold
 * sendMessage) the way React does: again only when its deps change, cleanup first.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { UIMessage } from "ai";

const sendMessage = jest.fn();
const setMessages = jest.fn();
const setInput = jest.fn();

const mockRefs: { current: unknown }[] = [];
let mockRefIndex = 0;
let mockEffect: { deps: unknown[]; cleanup?: () => void } | undefined;

jest.mock("react", () => {
  const actual = jest.requireActual<typeof import("react")>("react");
  return {
    ...actual,
    useRef: (init: unknown) => (mockRefs[mockRefIndex++] ??= { current: init }),
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
      if (!deps?.includes(sendMessage)) return;
      if (mockEffect && deps.every((d, i) => Object.is(d, mockEffect!.deps[i]))) return;
      mockEffect?.cleanup?.();
      mockEffect = { deps, cleanup: effect() ?? undefined };
    },
    // The input box is the panel's only useState("").
    useState: (init: unknown) => (init === "" ? ["", setInput] : actual.useState(init)),
  };
});

const mockUseChat = jest.fn();
jest.mock("@ai-sdk/react", () => ({
  useChat: (options: unknown) => mockUseChat(options),
}));
jest.mock("ai", () => ({ ...jest.requireActual("ai"), DefaultChatTransport: class {} }));
jest.mock("@/hooks/use-chat-persistence", () => ({
  useChatPersistence: () => ({
    sessions: [],
    activeSessionId: null,
    isLoadingSessions: false,
    createSession: jest.fn(),
    startNewSession: jest.fn(),
    loadMessages: jest.fn(),
    saveMessages: jest.fn(),
    deleteSession: jest.fn(),
  }),
}));
jest.mock("lucide-react", () => ({
  MessageSquarePlus: () => null,
  RefreshCcw: () => null,
  ArrowDown: () => null,
  Sparkles: () => null,
}));
jest.mock("@/components/chat/chat-messages", () => ({ ChatMessages: () => null }));
jest.mock("@/components/chat/chat-input", () => ({ ChatInput: () => null }));
jest.mock("@/components/chat/chat-empty-state", () => ({ ChatEmptyState: () => null }));
jest.mock("@/components/chat/chat-history", () => ({ ChatHistory: () => null }));
jest.mock("@/components/chat/agent-status", () => ({ AgentStatus: () => null }));
jest.mock("@ever-hust/ui/button", () => ({ Button: () => null }));
jest.mock("next/link", () => ({ __esModule: true, default: () => null }));

import { ChatPanel } from "@/components/chat/chat-panel";

const PROMPT = "Evaluate job 42 again";
const onInitialPromptConsumed = jest.fn();

const pendingCard = {
  id: "a1",
  role: "assistant",
  parts: [
    { type: "tool-applyJob", toolCallId: "call-1", state: "approval-requested", input: { jobId: 42 }, approval: { id: "ap-1" } },
  ],
} as UIMessage;

function render(initialPrompt: string | undefined, autoSend: boolean, messages: UIMessage[] = []) {
  mockRefIndex = 0;
  mockUseChat.mockReturnValue({
    messages,
    sendMessage,
    stop: jest.fn(),
    setMessages,
    status: "ready",
    error: undefined,
    addToolApprovalResponse: jest.fn(),
  });
  const client = new QueryClient();
  renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(ChatPanel, { initialPrompt, initialPromptAutoSend: autoSend, onInitialPromptConsumed }),
    ),
  );
  client.clear();
}

beforeAll(() => {
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = jest.fn();
});

beforeEach(() => {
  jest.useFakeTimers();
  mockRefs.length = 0;
  mockEffect = undefined;
  sendMessage.mockReset();
  setMessages.mockReset();
  setInput.mockReset();
  onInitialPromptConsumed.mockReset();
});

afterEach(() => jest.useRealTimers());

describe("ChatPanel initial prompt", () => {
  it("auto-sends the same prompt a second time once the context cleared the first", () => {
    render(PROMPT, true);
    render(PROMPT, true);
    expect(onInitialPromptConsumed).not.toHaveBeenCalled();
    jest.advanceTimersByTime(400);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenLastCalledWith({ text: PROMPT });
    expect(onInitialPromptConsumed).toHaveBeenCalledTimes(1);

    // The context clears the prompt, then a second click sets the same string.
    render(undefined, false);
    render(PROMPT, true);
    jest.advanceTimersByTime(400);
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(onInitialPromptConsumed).toHaveBeenCalledTimes(2);
  });

  it("pre-fills the same prompt a second time once the context cleared the first", () => {
    render(PROMPT, false);
    expect(setInput).toHaveBeenCalledWith(PROMPT);
    expect(onInitialPromptConsumed).toHaveBeenCalledTimes(1);

    render(undefined, false);
    render(PROMPT, false);
    expect(setInput).toHaveBeenCalledTimes(2);
    expect(onInitialPromptConsumed).toHaveBeenCalledTimes(2);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("turns an auto-send into a pre-fill while an approval card waits", () => {
    render(PROMPT, true, [pendingCard]);
    jest.advanceTimersByTime(400);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(setInput).toHaveBeenCalledWith(PROMPT);
    expect(onInitialPromptConsumed).toHaveBeenCalledTimes(1);
  });
});
