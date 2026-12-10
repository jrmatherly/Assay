// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { test, expect } from "../helpers/rate-limit";
import { db, jobs } from "@ever-hust/db";
import { eq } from "drizzle-orm";
import { seededJobIds } from "../seeded-jobs";
import { PAGE_FLOW_TEST_TIMEOUT_MS, retryOnceAfterRateLimit } from "../helpers/rate-limit";

test.use({ storageState: "tests/e2e/.auth/user.json" });

test.describe("Authenticated — Jobs page filters", () => {
  test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });

  async function titleOf(jobId: number): Promise<string> {
    const [job] = await db.select({ title: jobs.title }).from(jobs).where(eq(jobs.id, jobId)).limit(1);
    return job!.title;
  }

  test("the filters survive opening a job and coming back", async ({ page }) => {
    const title = await titleOf((await seededJobIds())[0]!);
    await retryOnceAfterRateLimit(page, async () => {
      // Each control is checked visible first: a bare click() waits out the whole test timeout,
      // which would leave retryOnceAfterRateLimit no time to run the flow again after a 429.
      await page.goto("/jobs");
      const search = page.getByRole("textbox", { name: "Search jobs by keyword" });
      await expect(search).toBeVisible();
      const count = page.getByRole("region", { name: "Job listings" }).getByText(/Showing [\d,]+ of [\d,]+ jobs/);
      await expect(count).toBeVisible();
      const unfiltered = await count.innerText();
      await search.fill(title);
      // The count line changes once the 300 ms debounce and the filtered load are done.
      await expect(count).not.toHaveText(unfiltered);
      const countText = await count.innerText();
      const details = page.getByRole("button", { name: `View ${title} details` }).first();
      await expect(details).toBeVisible();

      await details.click();
      const back = page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Jobs", exact: true });
      await expect(back).toBeVisible();
      await back.click();

      await expect(search).toHaveValue(title);
      await expect(count).toHaveText(countText);
    });
  });
});
