// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { test, expect, PAGE_FLOW_TEST_TIMEOUT_MS, retryOnceAfterRateLimit } from "../helpers/rate-limit";

// Authenticated via the storage state produced by the `setup` project (auth.setup.ts).
test.use({ storageState: "tests/e2e/.auth/user.json" });

test.describe("Authenticated — dashboard + user APIs", () => {
  test("loads /dashboard without redirecting to login", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/dashboard/);
  });

  test("no update loop while favorites have not loaded", async ({ page }) => {
    test.setTimeout(PAGE_FLOW_TEST_TIMEOUT_MS);
    // Until /api/user/favorites answers, the page must not re-sync favorites on every render.
    // React logs the loop only in development; apps/web/lib/__tests__/use-favorites.test.ts covers CI's build.
    let errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    await page.route("**/api/user/favorites", (route) =>
      route.request().method() === "GET" ? route.fulfill({ status: 500, body: "{}" }) : route.continue(),
    );
    await retryOnceAfterRateLimit(page, async () => {
      errors = [];
      await page.goto("/dashboard");
      await expect(page.locator("#chat-input").filter({ visible: true })).toBeVisible();
      await page.waitForTimeout(2_000);
      expect(errors.filter((e) => e.includes("Maximum update depth"))).toEqual([]);
    });
  });

  test("user applications API returns 200 with the pipeline shape", async ({ request }) => {
    const res = await request.get("/api/user/applications");
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.applications)).toBe(true);
  });

  test("user favorites API returns 200", async ({ request }) => {
    const res = await request.get("/api/user/favorites");
    expect(res.status()).toBe(200);
  });

  test("evaluations read endpoint is reachable when authenticated (404 for an unknown job, not 401)", async ({
    request,
  }) => {
    const res = await request.get("/api/evaluations/999999");
    expect(res.status()).not.toBe(401);
    expect([200, 404]).toContain(res.status());
  });
});
