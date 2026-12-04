// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { test, expect } from "../helpers/rate-limit";

test.use({ storageState: "tests/e2e/.auth/user.json" });

test.describe("Authenticated — profile", () => {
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
    await page.goto("/profile");
    const label = page.getByText("Role Level", { exact: true });
    await expect(label).toBeVisible();
    await expect(label.locator("xpath=following-sibling::p")).toHaveText("senior");
  });
});
