// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { test, expect } from "../helpers/rate-limit";
import { PAGE_FLOW_TEST_TIMEOUT_MS, retryOnceAfterRateLimit } from "../helpers/rate-limit";

test.use({
  storageState: "tests/e2e/.auth/user.json",
  viewport: { width: 375, height: 667 },
  hasTouch: true,
  isMobile: true,
});

test.describe("Authenticated — phone top bar", () => {
  test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });

  test("the bar holds the menu and the page title above the page", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      await page.goto("/jobs");
      const menu = page.getByRole("button", { name: "Open navigation menu" });
      const bar = page.locator("header").filter({ has: menu });
      await expect(bar).toBeVisible();
      await expect(bar).toContainText("Jobs");

      const main = page.locator("#main-content");
      const barBox = (await bar.boundingBox())!;
      const mainBox = (await main.boundingBox())!;
      expect(barBox.y + barBox.height).toBeLessThanOrEqual(mainBox.y);
      await expect(main).toHaveCSS("padding-top", "0px");
      const menuBox = (await menu.boundingBox())!;
      expect(menuBox.width).toBeGreaterThanOrEqual(44);
      expect(menuBox.height).toBeGreaterThanOrEqual(44);

      await menu.click();
      await expect(page.getByRole("button", { name: "Close navigation menu" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(menu).toBeFocused();

      await page.goto("/profile");
      await expect(page.locator("header").filter({ has: menu })).toContainText("My Profile");
    });
  });
});
