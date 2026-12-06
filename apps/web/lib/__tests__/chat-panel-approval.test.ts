/**
 * While an Approve/Deny card waits (a needsApproval tool, chat-messages-approval.test.ts),
 * ChatPanel sends nothing new: the AI SDK refuses a user message after a tool call with no
 * result, so every later message would answer "An error occurred.". Once the card is answered,
 * useChat resends the chat by itself (sendAutomaticallyWhen) so the server runs or refuses
 * the call.
 */
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { UIMessage } from "ai";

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
// The props ChatPanel hands its input and message list.
const mockInputProps: Record<string, unknown>[] = [];
const mockMessagesProps: Record<string, unknown>[] = [];
jest.mock("@/components/chat/chat-messages", () => ({
  ChatMessages: (props: Record<string, unknown>) => (mockMessagesProps.push(props), null),
}));
jest.mock("@/components/chat/chat-input", () => ({
  ChatInput: (props: Record<string, unknown>) => (mockInputProps.push(props), null),
}));
jest.mock("@/components/chat/chat-empty-state", () => ({ ChatEmptyState: () => null }));
jest.mock("@/components/chat/chat-history", () => ({ ChatHistory: () => null }));
jest.mock("@/components/chat/agent-status", () => ({ AgentStatus: () => null }));
jest.mock("@ever-hust/ui/button", () => ({ Button: () => null }));
jest.mock("next/link", () => ({ __esModule: true, default: () => null }));

import { ChatPanel } from "@/components/chat/chat-panel";

const user: UIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "Apply to job 42" }] };

function assistantWith(state: string, approved?: boolean): UIMessage {
  return {
    id: "a1",
    role: "assistant",
    parts: [
      { type: "step-start" },
      {
        type: "tool-applyJob",
        toolCallId: "call-1",
        state,
        input: { jobId: 42 },
        approval: { id: "approval-7", ...(approved === undefined ? {} : { approved }) },
      },
    ],
  } as UIMessage;
}

const sendMessage = jest.fn();
const setMessages = jest.fn();
const addToolApprovalResponse = jest.fn();

function renderPanel(messages: UIMessage[]) {
  mockInputProps.length = 0;
  mockMessagesProps.length = 0;
  mockUseChat.mockReturnValue({
    messages,
    sendMessage,
    stop: jest.fn(),
    setMessages,
    status: "ready",
    error: undefined,
    addToolApprovalResponse,
  });
  const client = new QueryClient();
  renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(ChatPanel, { initialPrompt: undefined })),
  );
  client.clear();
  return {
    input: mockInputProps.at(-1)!,
    list: mockMessagesProps.at(-1)!,
    options: mockUseChat.mock.calls.at(-1)![0] as {
      sendAutomaticallyWhen?: (arg: { messages: UIMessage[] }) => boolean | Promise<boolean>;
    },
  };
}

afterEach(() => jest.restoreAllMocks());

beforeEach(() => {
  mockUseChat.mockReset();
  sendMessage.mockReset();
  setMessages.mockReset();
  addToolApprovalResponse.mockReset();
});

describe("ChatPanel with an approval card", () => {
  function typed(text: string) {
    // The input box is the panel's only useState("").
    const realUseState = React.useState;
    jest
      .spyOn(React, "useState")
      .mockImplementation(((init: unknown) => (init === "" ? [text, jest.fn()] : realUseState(init))) as typeof React.useState);
  }

  it("sends nothing while the card waits", async () => {
    typed("apply to another one");
    const { input } = renderPanel([user, assistantWith("approval-requested")]);

    expect(input.blockedReason).toBe("Approve or deny the action above first");
    // ChatInput's Enter key and Send button both call onSend.
    await (input.onSend as () => Promise<void>)();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "drops an answered call whose reply never came (approved: %s) before sending, or the SDK refuses every later message",
    async (approved) => {
      typed("apply to another one");
      const answered = assistantWith("approval-responded", approved);
      const { input } = renderPanel([user, answered]);

      expect(input.blockedReason).toBeUndefined();
      await (input.onSend as () => Promise<void>)();

      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(setMessages.mock.invocationCallOrder[0]).toBeLessThan(sendMessage.mock.invocationCallOrder[0]!);
      const update = setMessages.mock.calls[0]![0] as (m: UIMessage[]) => UIMessage[];
      expect(update([user, answered])).toEqual([user, { ...answered, parts: [{ type: "step-start" }] }]);
    },
  );

  it("hands the card's answer to useChat's addToolApprovalResponse", () => {
    const { list } = renderPanel([user, assistantWith("approval-requested")]);

    expect(list.onApprovalResponse).toBe(addToolApprovalResponse);
  });

  it("resends the chat once the card is answered, and not before", async () => {
    const { options } = renderPanel([user]);
    const send = options.sendAutomaticallyWhen!;

    expect(await send({ messages: [user, assistantWith("approval-requested")] })).toBe(false);
    expect(await send({ messages: [user, assistantWith("approval-responded", true)] })).toBe(true);
    expect(await send({ messages: [user, assistantWith("approval-responded", false)] })).toBe(true);
  });
});
