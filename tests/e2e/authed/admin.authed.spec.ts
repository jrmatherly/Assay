// This `test` has a `request` that waits out a 429. The admin user has its own rate-limit budget.
import { existsSync } from "node:fs";
import { PAGE_FLOW_TEST_TIMEOUT_MS, expect, retryOnceAfterRateLimit, test } from "../helpers/rate-limit";
import { pageTitle } from "../../../apps/web/lib/page-title";

// Read-only: nothing here clicks Save, a role control or a delete.
// The path is ADMIN_AUTH_FILE in auth.setup.ts, which a spec can't import: it holds the setup tests.
const ADMIN_STATE = "tests/e2e/.auth/admin.json";
const JOB_STATS = "/api/admin/analytics/job-stats";
const ADMIN_PAGES = ["/admin", "/admin/users", "/admin/jobs", "/admin/analytics", "/admin/branding", "/admin/ai-config"];

test.describe("Admin", () => {
  test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });
  // Checked at run time, after the setup project: it skips the admin user when DATABASE_URL is not on this machine.
  test.use({
    storageState: async ({}, use) => {
      test.skip(!existsSync(ADMIN_STATE), "No admin user: its setup runs only against a local database");
      await use(ADMIN_STATE);
    },
  });

  test("job stats count every work mode", async ({ request }) => {
    const res = await request.get(JOB_STATS);
    expect(res.status()).toBe(200);
    const { remoteBreakdown } = (await res.json()) as { remoteBreakdown: { type: string; count: number }[] };
    expect(new Set(remoteBreakdown.map((r) => r.type))).toEqual(new Set(["Remote", "Hybrid", "On-site", "Not stated"]));
    for (const row of remoteBreakdown) expect(row.count, row.type).toBeGreaterThan(0);
  });

  // A Date put in raw `sql` without sql.param made both answer 500.
  test("the user growth chart's data loads", async ({ request }) => {
    const res = await request.get("/api/admin/analytics/user-growth?days=30");
    expect(res.status()).toBe(200);
    const rows = (await res.json()) as { date: string; count: number }[];
    expect(Array.isArray(rows)).toBe(true);
    // The admin user signed up today, so today's day is in the range.
    expect(rows.length).toBeGreaterThan(0);
  });

  test("the AI usage chart's data loads", async ({ request }) => {
    const res = await request.get("/api/admin/analytics/ai-usage?days=30");
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual(
      expect.objectContaining({
        totalChatSessions: expect.any(Number),
        totalMessages: expect.any(Number),
        dailyMessageCounts: expect.any(Array),
        chatSessionStatusBreakdown: expect.any(Array),
      })
    );
  });

  test.describe("on a desktop", () => {
    test.use({ viewport: { width: 1366, height: 768 } });

    test("the analytics page names its chart Work mode", async ({ page }) => {
      await retryOnceAfterRateLimit(page, async () => {
        await page.goto("/admin/analytics");
        await expect(page.getByRole("heading", { name: "Work mode", exact: true })).toBeVisible();
      });
    });
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });

    for (const path of ADMIN_PAGES) {
      test(`${path} has the top bar above the page`, async ({ page }) => {
        await retryOnceAfterRateLimit(page, async () => {
          await page.goto(path);
          const menu = page.getByRole("button", { name: "Open admin navigation menu" });
          const bar = page.locator("header").filter({ has: menu });
          await expect(bar).toBeVisible();
          await expect(bar.locator(":scope > span")).toHaveText(pageTitle(path));

          const barBox = (await bar.boundingBox())!;
          const mainBox = (await page.locator("#main-content").boundingBox())!;
          expect(barBox.y + barBox.height).toBeLessThanOrEqual(mainBox.y);
          const menuBox = (await menu.boundingBox())!;
          expect(menuBox.width).toBeGreaterThanOrEqual(44);
          expect(menuBox.height).toBeGreaterThanOrEqual(44);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        });
      });
    }

    test("the menu takes focus and Escape gives it back", async ({ page }) => {
      await retryOnceAfterRateLimit(page, async () => {
        await page.goto("/admin/users");
        const menu = page.getByRole("button", { name: "Open admin navigation menu" });
        await menu.click();
        await expect(page.getByRole("button", { name: "Close admin navigation menu" })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(menu).toBeFocused();
      });
    });
  });
});

test.describe("Admin — a signed-in non-admin", () => {
  test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });
  test.use({ storageState: "tests/e2e/.auth/user.json" });

  test("job stats answer 403", async ({ request }) => {
    expect((await request.get(JOB_STATS)).status()).toBe(403);
  });

  test("/admin redirects to /dashboard", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      await page.goto("/admin");
      await page.waitForURL("**/dashboard");
    });
  });
});
