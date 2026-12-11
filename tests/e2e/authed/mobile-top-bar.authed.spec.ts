// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { type Page } from "@playwright/test";
import { test, expect } from "../helpers/rate-limit";
import { PAGE_FLOW_TEST_TIMEOUT_MS, retryOnceAfterRateLimit } from "../helpers/rate-limit";
import { seededJobIds } from "../seeded-jobs";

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
      await expect(bar.locator(":scope > span")).toHaveText("Profile");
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

  test("the bar shows the page's own heading, hidden from the page itself", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      const bar = page.locator("header").filter({ has: page.getByRole("button", { name: "Open navigation menu" }) });
      const title = bar.locator(":scope > span");
      const h1 = page.locator("#main-content h1");

      await page.goto("/settings/api-docs");
      await expect(title).toHaveText("API Documentation");
      await expect(h1).toHaveCount(1);
      expect((await h1.boundingBox())!.height).toBeLessThanOrEqual(1);

      await page.goto("/profile");
      await expect(title).toHaveText("Profile");

      // Alerts' header has no description or actions, so its strip takes no space.
      await page.goto("/alerts");
      await expect(title).toHaveText("Alerts");
      expect((await h1.boundingBox())!.height).toBeLessThanOrEqual(1);
      const wrapper = page.locator("#main-content div:has(> div > div > h1)");
      const scroll = (await wrapper.locator("xpath=following-sibling::*[1]").boundingBox())!;
      const barBox = (await bar.boundingBox())!;
      expect(Math.abs(scroll.y - (barBox.y + barBox.height))).toBeLessThanOrEqual(1);
    });
  });

  test("/dashboard hides its heading row under the bar title", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      await page.goto("/dashboard");
      const bar = page.locator("header").filter({ has: page.getByRole("button", { name: "Open navigation menu" }) });
      await expect(bar).toContainText("Dashboard");
      const h1 = page.locator("#main-content h1");
      await expect(h1).toHaveCount(1);
      expect((await h1.boundingBox())!.height).toBeLessThanOrEqual(1);
      await expect(page.getByText("Your job search at a glance.", { exact: false })).toBeVisible();
    });
  });

  test("the bar counts saved jobs, and the description stays", async ({ page, request }) => {
    const [jobId] = await seededJobIds();
    // The POST toggles: a job already favorited would come back unfavorited, so check it is now favorited.
    const favorite = await request.post("/api/user/favorites", { data: { jobId } });
    expect(favorite.status()).toBe(200);
    expect((await favorite.json()).favorited).toBe(true);
    try {
      const n = ((await (await request.get("/api/user/favorites/list")).json()).favorites as unknown[]).length;
      await retryOnceAfterRateLimit(page, async () => {
        await page.goto("/favorites");
        const bar = page.locator("header").filter({ has: page.getByRole("button", { name: "Open navigation menu" }) });
        await expect(bar.locator(":scope > span")).toHaveText(`Saved Jobs · ${n.toLocaleString()}`);
        await expect(page.getByText("Jobs you've saved for later.", { exact: false })).toBeVisible();
      });
    } finally {
      await request.delete("/api/user/favorites", { data: { jobId } });
    }
  });

  test("client navigation shows the new page's title, never the old one", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      await page.goto("/profile");
      const menu = page.getByRole("button", { name: "Open navigation menu" });
      const title = page.locator("header").filter({ has: menu }).locator(":scope > span");
      const nav = page.getByRole("navigation", { name: "Navigation menu" });
      await expect(title).toHaveText("Profile");

      // toHaveText retries, so it can't see one stale frame: record [path, title] on every frame instead.
      const startSampling = () =>
        page.evaluate(() => {
          const w = window as unknown as { titleSamples: string[][] };
          w.titleSamples = [];
          const sample = () => {
            const span = document.querySelector('header:has(button[aria-label="Open navigation menu"]) > span');
            w.titleSamples.push([location.pathname, span?.textContent ?? ""]);
            requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        });
      // The frames shown at the new path with the old title; the sampler must have seen both paths.
      const staleFrames = async (oldPath: string, path: string, oldTitle: string) => {
        const read = () => page.evaluate(() => (window as unknown as { titleSamples: string[][] }).titleSamples);
        // A production build sets the URL and title before the next frame, so wait for a frame at the new path.
        await expect.poll(async () => (await read()).some(([p]) => p === path)).toBe(true);
        const samples = await read();
        expect(samples.some(([p]) => p === oldPath)).toBe(true);
        expect(samples.some(([p]) => p === path)).toBe(true);
        return samples.filter(([p, t]) => p === path && t === oldTitle);
      };

      // Two PageHeader pages: the new heading replaces the old one.
      await menu.click();
      await startSampling();
      await nav.getByRole("button", { name: "Settings", exact: true }).click();
      await page.waitForURL("**/settings");
      await expect(title).toHaveText("Settings");
      expect(await staleFrames("/profile", "/settings", "Profile")).toEqual([]);

      // No PageHeader on Jobs: the bar falls back to pageTitle.
      await menu.click();
      await startSampling();
      await nav.getByRole("button", { name: "Jobs", exact: true }).click();
      await page.waitForURL("**/jobs");
      await expect(title).toHaveText("Jobs");
      expect(await staleFrames("/settings", "/jobs", "Settings")).toEqual([]);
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

  test("the page heading shows in the page", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      await page.goto("/profile");
      await expect(page.locator("#main-content h1")).toHaveText("Profile");
      await expect(page.locator("#main-content h1")).toBeVisible();
    });
  });
});
