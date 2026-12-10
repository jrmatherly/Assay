// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import {
  PAGE_FLOW_TEST_TIMEOUT_MS,
  expect,
  retryOnceAfterRateLimit,
  test,
} from "../helpers/rate-limit";
import type { APIRequestContext } from "@playwright/test";

test.use({ storageState: "tests/e2e/.auth/user.json" });

/** Back to the default weights; every authed spec shares this user. */
async function clearWeights(request: APIRequestContext) {
  const res = await request.patch("/api/user/settings", { data: { preferences: { evaluationWeights: null } } });
  expect(res.ok()).toBe(true);
}

test.describe("Authenticated — profile", () => {
  // A 429 on the dashboard's profile check shows the onboarding wizard instead of the page.
  test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });

  test("GET profile returns 200 for the authenticated user", async ({ request }) => {
    const res = await request.get("/api/user/profile");
    expect(res.status()).toBe(200);
  });

  test("PATCH profile updates onboarding state", async ({ request }) => {
    const res = await request.patch("/api/user/profile", {
      data: { onboardingCompleted: true },
    });
    expect(res.status()).toBe(200);
  });

  // auth.setup.ts stores preferences.roleLevel as the text "senior", the shape chat saves left
  // before the tool wrote a list. The page called .join on it and showed its error screen.
  test("the profile page shows a role level stored as text", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      await page.goto("/profile");
      const label = page.getByText("Role Level", { exact: true });
      await expect(label).toBeVisible();
      await expect(label.locator("xpath=following-sibling::p")).toHaveText("Senior");
    });
  });

  test("edits a deal-breaker on the Profile page and keeps it after a reload", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      const breaker = `No e2e-${Date.now()}`;
      const card = () => page.getByRole("region", { name: "Job Preferences" });

      await page.goto("/profile");
      // Fails within expect's timeout, leaving time for the retry; a click would wait out the test.
      await expect(card().getByRole("button", { name: "Edit" })).toBeVisible();
      await card().getByRole("button", { name: "Edit" }).click();
      // Typed but not added with Enter or Add: Save still keeps it.
      await card().getByLabel("Deal-breakers").fill(breaker);
      await card().getByRole("button", { name: "Save" }).click();
      // Back in view mode only once the save answered: the chip shows in the editor before it.
      await expect(card().getByRole("button", { name: "Edit" })).toBeVisible();
      await expect(card().getByText(breaker)).toBeVisible();

      await page.reload();
      await expect(card().getByText(breaker)).toBeVisible();

      // Remove what this attempt added. A first attempt cut off after Save leaves its own value
      // until the next run.
      await card().getByRole("button", { name: "Edit" }).click();
      await card().getByRole("button", { name: `Remove ${breaker}` }).click();
      await card().getByRole("button", { name: "Save" }).click();
      await expect(card().getByRole("button", { name: "Edit" })).toBeVisible();
      await expect(card().getByText(breaker)).toHaveCount(0);
    });
  });

  test("adds a target role on the Profile page and keeps it after a reload", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      const role = `E2E Platform Engineer ${Date.now()}`;
      const card = () => page.getByRole("region", { name: "Job Preferences" });

      await page.goto("/profile");
      // Fails within expect's timeout, leaving time for the retry; a click would wait out the test.
      await expect(card().getByRole("button", { name: "Edit" })).toBeVisible();
      await card().getByRole("button", { name: "Edit" }).click();
      await card().getByLabel("Target roles").fill(role);
      await card().getByLabel("Target roles").press("Enter");
      await card().getByRole("button", { name: "Save" }).click();
      await expect(card().getByRole("button", { name: "Edit" })).toBeVisible();

      await page.reload();
      await expect(card().getByText(role)).toBeVisible();

      await card().getByRole("button", { name: "Edit" }).click();
      await card().getByRole("button", { name: `Remove ${role}` }).click();
      await card().getByRole("button", { name: "Save" }).click();
      await expect(card().getByRole("button", { name: "Edit" })).toBeVisible();
      await expect(card().getByText(role)).toHaveCount(0);
    });
  });

  test("What matters most saves a weight, keeps it after a reload, and resets", async ({ page, request }) => {
    const card = () => page.getByRole("region", { name: "What matters most" });
    const pay = () => card().getByLabel("Pay", { exact: true });
    const payShare = () => pay().locator("xpath=following-sibling::span");
    try {
      await retryOnceAfterRateLimit(page, async () => {
        // A retry after a 429 past Save would otherwise start with Pay at 30.
        await clearWeights(request);
        await page.goto("/profile");
        // Fails within expect's timeout, leaving time for the retry; a click would wait out the test.
        await expect(pay()).toHaveValue("10");
        await expect(card().getByRole("button", { name: "Save" })).toBeDisabled();
        await expect(payShare()).toHaveText("10%");

        // 30 of 120 in all.
        await pay().fill("30");
        await expect(payShare()).toHaveText("25%");
        await card().getByRole("button", { name: "Save" }).click();
        await expect(card().getByRole("button", { name: "Save" })).toBeDisabled();

        await page.reload();
        await expect(pay()).toHaveValue("30");

        await card().getByRole("button", { name: "Reset to defaults" }).click();
        await expect(pay()).toHaveValue("10");
        await page.reload();
        await expect(pay()).toHaveValue("10");
        await expect(card().getByRole("button", { name: "Save" })).toBeDisabled();
      });
    } finally {
      await clearWeights(request);
    }
  });

  test("What matters most refuses a negative weight", async ({ page, request }) => {
    try {
      await retryOnceAfterRateLimit(page, async () => {
        const card = page.getByRole("region", { name: "What matters most" });
        await page.goto("/profile");
        await expect(card.getByLabel("Pay", { exact: true })).toBeVisible();
        await card.getByLabel("Pay", { exact: true }).fill("-1");
        await card.getByRole("button", { name: "Save" }).click();
        await expect(card.getByRole("alert")).toBeVisible();
      });
    } finally {
      // A validation regression would store -1 on the shared user.
      await clearWeights(request);
    }
  });
});
