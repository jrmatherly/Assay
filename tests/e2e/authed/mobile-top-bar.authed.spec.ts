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

  test("the jobs count and Compare sit in the bar", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      await page.goto("/jobs");
      const bar = page.locator("header").filter({ has: page.getByRole("button", { name: "Open navigation menu" }) });
      await expect(bar.getByText(/^[\d,]+ of [\d,]+ jobs$/)).toBeVisible();
      await expect(page.getByRole("region", { name: "Job listings" }).getByText(/Showing/)).toBeHidden();
      const compare = bar.getByRole("button", { name: "Enter compare mode" });
      await expect(compare).toBeVisible();
      await compare.click();
      await expect(bar.getByRole("button", { name: "Exit compare mode" })).toBeVisible();
    });
  });

  test.describe("at 360 px", () => {
    test.use({ viewport: { width: 360, height: 780 } });

    test("the bar stays one line and the title keeps room", async ({ page }) => {
      await retryOnceAfterRateLimit(page, async () => {
        await page.goto("/jobs");
        const bar = page.locator("header").filter({ has: page.getByRole("button", { name: "Open navigation menu" }) });
        await expect(bar.getByText(/^[\d,]+ of [\d,]+ jobs$/)).toBeVisible();
        await expect(bar.getByRole("button", { name: "Enter compare mode" })).toBeVisible();
        const box = (await bar.boundingBox())!;
        expect(Math.abs(box.height - 56)).toBeLessThanOrEqual(1);
        expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        const title = (await bar.locator(":scope > span").boundingBox())!;
        expect(title.width).toBeGreaterThan(0);
      });
    });
  });
});

test.describe("Authenticated — no phone top bar on desktop", () => {
  test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });

  test("the count shows in the canvas and no bar shows", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      await page.goto("/jobs");
      await expect(page.getByRole("region", { name: "Job listings" }).getByText(/Showing/)).toBeVisible();
      await expect(page.locator("header").filter({ has: page.getByRole("button", { name: "Open navigation menu" }) })).toBeHidden();
    });
  });
});
