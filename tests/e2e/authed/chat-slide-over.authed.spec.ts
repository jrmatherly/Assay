// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import type { Page } from "@playwright/test";
import { test, expect } from "../helpers/rate-limit";
import { PAGE_FLOW_TEST_TIMEOUT_MS, retryOnceAfterRateLimit } from "../helpers/rate-limit";

test.use({ storageState: "tests/e2e/.auth/user.json" });

const REPLY = "Sent from the phone chat.";

/** POST /api/ai/chat answers one canned text turn (AI SDK 6 UI message stream), so no model is called. */
async function stubChat(page: Page) {
  const chunks = [
    { type: "start", messageId: crypto.randomUUID() },
    { type: "start-step" },
    { type: "text-start", id: "text-1" },
    { type: "text-delta", id: "text-1", delta: REPLY },
    { type: "text-end", id: "text-1" },
    { type: "finish-step" },
    { type: "finish" },
  ];
  const body = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  await page.unroute("**/api/ai/chat");
  await page.route("**/api/ai/chat", (route) =>
    route.request().method() !== "POST"
      ? route.fallback()
      : route.fulfill({
          status: 200,
          headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
          body,
        })
  );
}

for (const viewport of [{ width: 375, height: 667 }, { width: 320, height: 568 }]) {
  test.describe(`Authenticated — phone chat slide-over at ${viewport.width}×${viewport.height}`, () => {
    test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });
    test.use({ viewport, hasTouch: true, isMobile: true });

    test("the Send button is on screen and sends", async ({ page }) => {
      await retryOnceAfterRateLimit(page, async () => {
        await stubChat(page);
        await page.goto("/dashboard");
        // The dev-only devtools button covers "Open chat" on phones.
        await page.getByRole("button", { name: "Open chat" }).dispatchEvent("click");
        await page.locator("#chat-input").filter({ visible: true }).fill("Hello from a phone");
        const send = page.getByRole("button", { name: "Send message" }).filter({ visible: true });
        await expect(send).toBeInViewport({ ratio: 1 });
        await send.click();
        await expect(page.getByText(REPLY).filter({ visible: true })).toBeVisible();
        await expect(send).toBeInViewport({ ratio: 1 });
      });
    });
  });
}
