// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { test, expect } from "../helpers/rate-limit";
import { db, jobs } from "@ever-hust/db";
import { eq } from "drizzle-orm";
import { seededJobIds } from "../seeded-jobs";
import { PAGE_FLOW_TEST_TIMEOUT_MS, retryOnceAfterRateLimit } from "../helpers/rate-limit";

test.use({ storageState: "tests/e2e/.auth/user.json" });

// A saved evaluation is shown again with no model call: on the job page, and through Best for me's
// "Scored only" list, whose fit label opens the job. auth.setup seeds a 95-score evaluation for the
// second seeded job, stored without an input fingerprint, so it reads as scored before the profile
// changed. No spec evaluates the fourth seeded job.
test.describe("Authenticated — saved evaluations", () => {
  test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });

  async function titleOf(jobId: number): Promise<string> {
    const [job] = await db.select({ title: jobs.title }).from(jobs).where(eq(jobs.id, jobId)).limit(1);
    return job!.title;
  }

  test("the evaluation route says whether the score predates the profile", async ({ request }) => {
    const evaluatedJobId = (await seededJobIds())[1]!;
    const res = await request.get(`/api/evaluations/${evaluatedJobId}`);
    expect(res.status()).toBe(200);
    const { evaluation } = (await res.json()) as { evaluation: { score: number; stale: boolean | null } };
    expect(evaluation.score).toBe(95);
    expect(evaluation.stale).toBe(true);
  });

  test("Scored only lists just the evaluated jobs", async ({ request }) => {
    const evaluatedJobId = (await seededJobIds())[1]!;
    const res = await request.get("/api/user/recommended-jobs?limit=100&scoredOnly=true");
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { jobs: { id: number; fitScore: number | null }[]; total: number };
    expect(body.jobs.length).toBeGreaterThan(0);
    expect(body.jobs.every((j) => j.fitScore !== null)).toBe(true);
    expect(body.jobs.map((j) => j.id)).toContain(evaluatedJobId);
    expect(body.total).toBe(body.jobs.length);
  });

  test("the job page shows the saved evaluation", async ({ page }) => {
    const evaluatedJobId = (await seededJobIds())[1]!;
    await retryOnceAfterRateLimit(page, async () => {
      // In the server's HTML, so the page doesn't shift when the card's script loads.
      const html = await (await page.request.get(`/jobs/${evaluatedJobId}`)).text();
      expect(html).toContain("Seeded high-fit evaluation for E2E.");
      await page.goto(`/jobs/${evaluatedJobId}`);
      const section = page.getByRole("region", { name: "Your saved evaluation" });
      await expect(section.getByRole("heading", { name: "Your fit", exact: true })).toBeVisible();
      // The page names the job, so the card doesn't repeat it.
      await expect(section.getByText("Job Fit:")).toHaveCount(0);
      await expect(section.getByText("Seeded high-fit evaluation for E2E.")).toBeVisible();
      await expect(section.getByText("Scored before your profile changed")).toBeVisible();
      await expect(section.getByRole("button", { name: "Evaluate again" })).toBeVisible();
    });
  });

  // The page reads the evaluation on the server, so it asks the API nothing.
  test("a job with no evaluation shows none", async ({ page }) => {
    const unevaluatedJobId = (await seededJobIds())[3]!;
    await retryOnceAfterRateLimit(page, async () => {
      const evaluationRequests: string[] = [];
      page.on("request", (r) => {
        if (r.url().includes("/api/evaluations/")) evaluationRequests.push(r.url());
      });
      await page.goto(`/jobs/${unevaluatedJobId}`);
      await expect(page.getByRole("heading", { level: 1, name: await titleOf(unevaluatedJobId) })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Your fit", exact: true })).toHaveCount(0);
      expect(evaluationRequests).toEqual([]);
    });
  });

  test("Best for me, Scored only, then the fit label opens the job's evaluation", async ({ page }) => {
    const evaluatedJobId = (await seededJobIds())[1]!;
    const title = await titleOf(evaluatedJobId);
    await retryOnceAfterRateLimit(page, async () => {
      // Each control is checked visible first: a bare click() waits out the whole test timeout,
      // which would leave retryOnceAfterRateLimit no time to run the flow again after a 429.
      await page.goto("/jobs");
      // One name in both states; aria-pressed carries the state.
      const bestForMe = page.getByRole("button", { name: "Best for me", exact: true });
      await expect(bestForMe).toBeVisible();
      await expect(bestForMe).toHaveAttribute("aria-pressed", "false");
      await bestForMe.click();
      const scoredOnly = page.getByRole("button", { name: "Scored only" });
      await expect(scoredOnly).toBeVisible();
      await scoredOnly.click();
      await expect(scoredOnly).toHaveAttribute("aria-pressed", "true");
      const label = page.getByRole("button", { name: new RegExp(`^Open your evaluation of ${escapeRegex(title)}`) }).first();
      await expect(label).toBeVisible();
      await label.click();
      await expect(page).toHaveURL(new RegExp(`/jobs/${evaluatedJobId}$`));
      await expect(page.getByRole("heading", { name: "Your fit", exact: true })).toBeVisible();
      // Back to the list through the breadcrumb: Best for me and Scored only are still on.
      await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Jobs", exact: true }).click();
      await expect(page).toHaveURL(/\/jobs$/);
      await expect(bestForMe).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("button", { name: "Scored only" })).toHaveAttribute("aria-pressed", "true");
      // The rows too: a fit label renders only on Best for me cards.
      await expect(label).toBeVisible();
    });
  });
});

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
