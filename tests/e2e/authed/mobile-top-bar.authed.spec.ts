// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { test, expect, type Page } from "../helpers/rate-limit";
import { PAGE_FLOW_TEST_TIMEOUT_MS, retryOnceAfterRateLimit } from "../helpers/rate-limit";

test.use({
  storageState: "tests/e2e/.auth/user.json",
  viewport: { width: 375, height: 667 },
  hasTouch: true,
  isMobile: true,
});

/** Report a five-digit total for the Jobs page's list, the widest count the bar has to hold. */
async function stubLargeTotal(page: Page) {
  await page.route("**/api/jobs/search**", async (route) => {
    const response = await route.fetch();
    route.fulfill({ response, json: { ...(await response.json()), total: 64815 } });
  });
}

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

      // A client-side navigation away from /jobs must take the count and Compare out of the bar.
      await menu.click();
      await page.getByRole("navigation", { name: "Navigation menu" }).getByRole("button", { name: "My Profile" }).click();
      await page.waitForURL("**/profile");
      await expect(bar).toContainText("My Profile");
      await expect(page.locator("#top-bar-actions")).toBeHidden();
      await expect(bar.getByRole("button", { name: "Enter compare mode" })).toHaveCount(0);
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
      await expect(page.getByRole("button", { name: /^Select .+ for comparison$/ }).first()).toBeVisible();
    });
  });

  for (const width of [360, 320]) {
    test.describe(`at ${width} px with a five-digit total`, () => {
      test.use({ viewport: { width, height: 780 } });

      test("the bar stays one line and the title keeps room", async ({ page }) => {
        await retryOnceAfterRateLimit(page, async () => {
          await stubLargeTotal(page);
          await page.goto("/jobs");
          const bar = page.locator("header").filter({ has: page.getByRole("button", { name: "Open navigation menu" }) });
          await expect(bar.getByText(/^[\d,]+ of 64,815 jobs$/)).toBeAttached();
          await expect(bar.getByRole("button", { name: "Enter compare mode" })).toBeVisible();
          const box = (await bar.boundingBox())!;
          expect(Math.abs(box.height - 56)).toBeLessThanOrEqual(1);
          expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
          const title = (await bar.locator(":scope > span").boundingBox())!;
          // "Jobs" is about 30 px; the count truncates before the title does.
          expect(title.width).toBeGreaterThanOrEqual(64);
        });
      });
    });
  }
});

test.describe("Authenticated — no phone top bar on desktop", () => {
  test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });

  test("the count shows in the canvas and no bar shows", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      await page.goto("/jobs");
      await expect(page.getByRole("region", { name: "Job listings" }).getByText(/Showing/)).toBeVisible();
      await expect(page.locator("#top-bar-actions")).toBeHidden();
      await expect(page.getByRole("button", { name: "Enter compare mode" })).toHaveCount(1);
    });
  });
});
