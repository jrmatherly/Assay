import { test, expect, type Page } from "@playwright/test";
import { PAGE_FLOW_TEST_TIMEOUT_MS, retryOnceAfterRateLimit } from "../helpers/rate-limit";

// Authenticated via the storage state produced by the `setup` project (auth.setup.ts).
test.use({ storageState: "tests/e2e/.auth/user.json" });

/**
 * applyJob waits for the user's Approve (needsApproval, packages/ai/src/policy/chat-tool-approval.ts).
 * The chat shows the waiting call as an Approve/Deny card, blocks the input until it is answered,
 * and resends the chat with the answer.
 *
 * POST /api/ai/chat is stubbed with canned UI message streams (AI SDK 6 protocol). No model is
 * called, so this runs in every CI.
 */

const TOOL_CALL_ID = "call-e2e-apply";
const APPROVAL_ID = "approval-e2e-apply";
const DONE_REPLY = "Your application is started.";

function sse(chunks: unknown[]): string {
  return chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
}

/** The model called applyJob, and the server stopped to ask the user. */
const approvalRequest = sse([
  { type: "start", messageId: crypto.randomUUID() },
  { type: "start-step" },
  { type: "tool-input-start", toolCallId: TOOL_CALL_ID, toolName: "applyJob" },
  { type: "tool-input-available", toolCallId: TOOL_CALL_ID, toolName: "applyJob", input: { jobId: 42 } },
  { type: "tool-approval-request", approvalId: APPROVAL_ID, toolCallId: TOOL_CALL_ID, signature: "sig" },
  { type: "finish-step" },
  { type: "finish" },
]);

/** The continuation after Approve: the tool ran, then the reply. */
const afterApproval = sse([
  { type: "start" },
  { type: "start-step" },
  { type: "tool-output-available", toolCallId: TOOL_CALL_ID, output: { applied: true } },
  { type: "finish-step" },
  { type: "start-step" },
  { type: "text-start", id: "text-1" },
  { type: "text-delta", id: "text-1", delta: DONE_REPLY },
  { type: "text-end", id: "text-1" },
  { type: "finish-step" },
  { type: "finish" },
]);

/** Answers the chat's POSTs with `bodies` in order and records each request's messages. */
async function stubChat(page: Page, bodies: string[]) {
  const requests: Array<{ messages: Array<{ role: string; parts: Array<Record<string, unknown>> }> }> = [];
  await page.unroute("**/api/ai/chat");
  await page.route("**/api/ai/chat", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        "x-vercel-ai-ui-message-stream": "v1",
      },
      body: bodies[Math.min(requests.length - 1, bodies.length - 1)]!,
    });
  });
  return requests;
}

test.describe("Authenticated — chat tool approval", () => {
  test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });

  test("applyJob waits on an Approve card, and Approve resends the chat with the answer", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      const requests = await stubChat(page, [approvalRequest, afterApproval]);
      await page.goto("/dashboard");

      const input = page.locator("#chat-input");
      await input.fill("Apply to job 42");
      await page.getByRole("button", { name: "Send message" }).click();

      await expect(page.getByText("Apply to Job", { exact: true })).toBeVisible();
      await expect(page.getByText("job #42")).toBeVisible();
      await expect(input).toBeDisabled();
      await expect(page.getByText("Approve or deny the action above first")).toBeVisible();

      await page.getByRole("button", { name: "Approve" }).click();

      await expect(page.getByText(DONE_REPLY)).toBeVisible();
      await expect(page.getByText("Started application")).toBeVisible();
      await expect(input).toBeEnabled();

      expect(requests).toHaveLength(2);
      const last = requests[1]!.messages.at(-1)!;
      expect(last.role).toBe("assistant");
      expect(last.parts.find((p) => p.type === "tool-applyJob")).toMatchObject({
        state: "approval-responded",
        approval: { id: APPROVAL_ID, approved: true, signature: "sig" },
      });
    });
  });
});
