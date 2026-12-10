import { test, expect } from "@playwright/test";
import { PAGE_FLOW_TEST_TIMEOUT_MS, retryOnceAfterRateLimit } from "../helpers/rate-limit";

test.use({ storageState: "tests/e2e/.auth/user.json" });

// These client pages inherited the dashboard's "Dashboard" tab title (WCAG 2.4.2).
const PAGES: [path: string, title: string][] = [
  ["/alerts", "Alerts"],
  ["/account", "Account"],
  ["/subscriptions", "Subscriptions"],
  ["/organizations", "Organizations"],
  ["/referral", "Referral Program"],
  ["/developer", "Developer API"],
  ["/settings/api-docs", "API Documentation"],
];

test.describe("Authenticated — browser tab titles", () => {
  test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });

  test("each client page names itself in the tab title", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      for (const [path, title] of PAGES) {
        await page.goto(path);
        await expect(page).toHaveTitle(new RegExp(`^${title} \\|`));
      }
    });
  });
});
