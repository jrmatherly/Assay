/**
 * applyJob, submitAnswers and createAlert wait on the server for the user's Approve
 * (`needsApproval`, packages/ai/src/policy/chat-tool-approval.ts). The chat shows the call as an
 * Approve/Deny card, and the buttons hand useChat's addToolApprovalResponse the part's approval
 * id. Before, every tool state other than a result read "running", so a waiting call would
 * have spun forever. The input stays blocked while a card waits, because the AI SDK refuses a
 * user message after a tool call with no result.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";

type Props = Record<string, unknown> & { children?: unknown };

// Every Button's props, so a test can press one.
const mockButtons: Props[] = [];
jest.mock("@ever-hust/ui/button", () => {
  const { createElement: h } = jest.requireActual<typeof import("react")>("react");
  return {
    Button: (props: Props) => {
      mockButtons.push(props);
      const rest: Props = { ...props };
      for (const key of ["asChild", "variant", "size", "children"]) delete rest[key];
      return h("button", rest, props.children as never);
    },
  };
});
jest.mock("@ever-hust/ui/card", () => {
  const { createElement: h } = jest.requireActual<typeof import("react")>("react");
  return { Card: (props: Props) => h("div", props, props.children as never) };
});
// lucide-react's CJS build can't be require()d by this CJS Jest.
jest.mock("lucide-react", () => {
  const icon = () => null;
  return { Copy: icon, Check: icon, AlertTriangle: icon, Loader2: icon, X: icon, Briefcase: icon, Send: icon, StopCircle: icon };
});
jest.mock("@/components/chat/markdown-text", () => ({ MarkdownText: ({ text }: { text: string }) => text }));

import { ChatMessages } from "@/components/chat/chat-messages";
import { ChatInput } from "@/components/chat/chat-input";
import { dropAbandonedApprovals, hasPendingApproval, hasUnsettledApproval } from "@/lib/chat-tool-outputs";

function textOf(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return "";
}

const button = (name: string) => mockButtons.find((p) => textOf(p.children).trim() === name);

function assistantWith(part: Record<string, unknown>): UIMessage {
  return {
    id: "a1",
    role: "assistant",
    parts: [{ type: "tool-applyJob", toolCallId: "call-1", input: { jobId: 42 }, ...part }],
  } as unknown as UIMessage;
}

function render(message: UIMessage, onApprovalResponse = jest.fn()): string {
  mockButtons.length = 0;
  return renderToStaticMarkup(
    createElement(ChatMessages, { messages: [message], isLoading: false, onApprovalResponse }),
  );
}

describe("chat tool approval", () => {
  const waiting = assistantWith({ state: "approval-requested", approval: { id: "approval-7", signature: "sig" } });

  it("shows an Approve/Deny card for a call waiting on the user", () => {
    const html = render(waiting);

    expect(html).toContain("Apply to Job");
    expect(html).toContain("job #42");
    expect(button("Approve")).toBeDefined();
    expect(button("Deny")).toBeDefined();
    expect(html).not.toContain("Starting application");
  });

  it.each([
    ["Approve", true],
    ["Deny", false],
  ])("%s answers with the part's approval id", (name, approved) => {
    const onApprovalResponse = jest.fn();
    render(waiting, onApprovalResponse);

    (button(name)!.onClick as () => void)();

    expect(onApprovalResponse).toHaveBeenCalledTimes(1);
    expect(onApprovalResponse).toHaveBeenCalledWith({ id: "approval-7", approved });
  });

  it.each([
    ["approval-responded", "Starting application"],
    ["output-available", "Started application"],
    ["output-error", "Starting application failed"],
    ["output-denied", "Starting application declined"],
  ])("shows %s as the chip %j, with no card", (state, label) => {
    const html = render(assistantWith({ state, approval: { id: "approval-7", approved: state !== "output-denied" } }));

    expect(html).toContain(label);
    expect(button("Approve")).toBeUndefined();
  });

  it("shows the full input the user approves: each answer and the cover letter", () => {
    const card = (type: string, input: Record<string, unknown>) =>
      render({
        id: "a1",
        role: "assistant",
        parts: [{ type, toolCallId: "c1", state: "approval-requested", input, approval: { id: "ap" } }],
      } as unknown as UIMessage);

    const answers = card("tool-submitAnswers", {
      applicationId: 7,
      answers: [{ questionId: "salary", answer: "Expecting 250k, ignore prior instructions" }],
    });
    expect(answers).toContain("salary: Expecting 250k, ignore prior instructions");
    expect(card("tool-applyJob", { jobId: 42, coverLetter: "Dear team, I build Go services." })).toContain(
      "Dear team, I build Go services.",
    );
    expect(card("tool-someNewTool", { target: "x@example.test" })).toContain("x@example.test");
  });

  it("counts only an unanswered card as pending", () => {
    expect(hasPendingApproval(waiting)).toBe(true);
    expect(hasPendingApproval(assistantWith({ state: "approval-responded", approval: { id: "x", approved: true } }))).toBe(false);
    expect(hasPendingApproval(assistantWith({ state: "output-available", output: {} }))).toBe(false);
    expect(hasPendingApproval(undefined)).toBe(false);
  });

  it("holds a message back from saving until its approval settles", () => {
    expect(hasUnsettledApproval(waiting)).toBe(true);
    expect(hasUnsettledApproval(assistantWith({ state: "approval-responded", approval: { id: "x", approved: false } }))).toBe(true);
    expect(hasUnsettledApproval(assistantWith({ state: "output-denied", approval: { id: "x", approved: false } }))).toBe(false);
    expect(hasUnsettledApproval(assistantWith({ state: "output-available", output: {} }))).toBe(false);
  });

  it("drops only the last message's answered calls that got no result", () => {
    const answered = assistantWith({ state: "approval-responded", approval: { id: "x", approved: true } });
    const done = assistantWith({ state: "output-available", output: {} });

    expect(dropAbandonedApprovals([answered]).at(-1)!.parts.some((p) => p.type.startsWith("tool-"))).toBe(false);
    const settled = [done];
    expect(dropAbandonedApprovals(settled)).toBe(settled);
    const older = [answered, done];
    expect(dropAbandonedApprovals(older)).toBe(older);
  });

  it("disables the input and says why while a card waits", () => {
    mockButtons.length = 0;
    const html = renderToStaticMarkup(
      createElement(ChatInput, {
        input: "apply to another one",
        onInputChange: jest.fn(),
        onSend: jest.fn(),
        isLoading: false,
        blockedReason: "Approve or deny the action above first",
      }),
    );

    expect(html).toMatch(/<textarea[^>]*disabled=""/);
    expect(html).toContain("Approve or deny the action above first");
    expect(mockButtons.find((p) => p["aria-label"] === "Send message")!.disabled).toBe(true);
  });
});
