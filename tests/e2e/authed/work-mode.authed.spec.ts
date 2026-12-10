// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { db, jobs } from "@ever-hust/db";
import { asc, like } from "drizzle-orm";
import {
  PAGE_FLOW_TEST_TIMEOUT_MS,
  expect,
  retryOnceAfterRateLimit,
  test,
} from "../helpers/rate-limit";
import { seededJobIds } from "../seeded-jobs";

test.use({ storageState: "tests/e2e/.auth/user.json" });

/**
 * A seeded hybrid job past the four other specs own. No seeded hybrid title is unique, so its card
 * is told apart by title and company, the name of its `article`.
 */
async function hybridJob(): Promise<{ id: number; title: string; card: string } | undefined> {
  const owned = new Set(await seededJobIds());
  const rows = await db
    .select({ id: jobs.id, title: jobs.title, company: jobs.companyName, workMode: jobs.workMode })
    .from(jobs)
    .where(like(jobs.externalId, "%-seed-%"))
    .orderBy(asc(jobs.id));
  const cardOf = (r: (typeof rows)[number]) => `${r.title} at ${r.company ?? "Unknown Company"}`;
  const count = new Map<string, number>();
  for (const r of rows) count.set(cardOf(r), (count.get(cardOf(r)) ?? 0) + 1);
  const job = rows.find((r) => r.workMode === "hybrid" && count.get(cardOf(r)) === 1 && !owned.has(r.id));
  // CI's seed always has one, so losing it there fails instead of skipping both tests unseen.
  if (!job && process.env.CI) throw new Error("No seeded hybrid job with a unique title and company");
  return job && { id: job.id, title: job.title, card: cardOf(job) };
}

test.describe("Authenticated — hybrid work mode", () => {
  test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });

  test("the job page shows a Hybrid badge and work mode", async ({ page }) => {
    const job = await hybridJob();
    test.skip(!job, "No seeded hybrid job with a unique title and company");
    await retryOnceAfterRateLimit(page, async () => {
      await page.goto(`/jobs/${job!.id}`);
      await expect(page.locator('[data-slot="badge"]').getByText("Hybrid", { exact: true })).toBeVisible();
      const label = page.getByText("Work mode", { exact: true });
      await expect(label.locator("xpath=following-sibling::dd")).toHaveText("Hybrid");
    });
  });

  test("the job card shows Hybrid, not Remote", async ({ page }) => {
    const job = await hybridJob();
    test.skip(!job, "No seeded hybrid job with a unique title and company");
    await retryOnceAfterRateLimit(page, async () => {
      await page.goto("/jobs");
      const search = page.getByRole("textbox", { name: "Search jobs by keyword" });
      await expect(search).toBeVisible();
      const listings = page.getByRole("region", { name: "Job listings" });
      const count = listings.getByText(/Showing [\d,]+ of [\d,]+ jobs/);
      await expect(count).toBeVisible();
      const unfiltered = await count.innerText();
      await search.fill(job!.title);
      // The count line changes once the 300 ms debounce and the filtered load are done.
      await expect(count).not.toHaveText(unfiltered);

      const card = listings.getByRole("article", { name: job!.card, exact: true });
      await expect(card.getByText("Hybrid", { exact: true })).toBeVisible();
      await expect(card.getByText("Remote", { exact: true })).toHaveCount(0);
    });
  });
});
