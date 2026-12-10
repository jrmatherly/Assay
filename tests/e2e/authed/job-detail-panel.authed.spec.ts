// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { test, expect, type Page } from "../helpers/rate-limit";
import { db, jobs } from "@ever-hust/db";
import { eq } from "drizzle-orm";
import { seededJobIds } from "../seeded-jobs";
import { PAGE_FLOW_TEST_TIMEOUT_MS, retryOnceAfterRateLimit } from "../helpers/rate-limit";

test.use({ storageState: "tests/e2e/.auth/user.json" });

const DESCRIPTION =
  "## About\n**Acme** builds [tools](https://acme.test).\n\n- Go\n- Rust\n\n<p>HTML <b>part</b></p><script>window.__xss=1</script>";

/**
 * The dashboard lists jobs only after a chat search, so POST /api/ai/chat answers one canned searchJobs
 * turn (as in chat-canvas-sync.authed.spec.ts) whose job is a seeded one. The panel then fetches that job
 * from the database, in an effect, so only a browser sees what it renders.
 */
async function stubSearch(page: Page, job: { id: number; title: string }) {
  const toolCallId = "call-e2e-detail-panel";
  const chunks = [
    { type: "start", messageId: crypto.randomUUID() },
    { type: "start-step" },
    { type: "tool-input-start", toolCallId, toolName: "searchJobs" },
    { type: "tool-input-available", toolCallId, toolName: "searchJobs", input: { query: job.title, limit: 10 } },
    {
      type: "tool-output-available",
      toolCallId,
      output: {
        jobs: [
          {
            ...job,
            externalId: "e2e-detail-panel",
            companyName: "Acme",
            companyLogo: null,
            companyUrl: null,
            jobUrl: "https://jobs.example.com/e2e-detail-panel",
            applyUrl: null,
            locationCity: "Remote",
            locationState: null,
            locationCountry: "US",
            isRemote: true,
            workMode: "remote",
            jobType: ["fulltime"],
            salaryMin: null,
            salaryMax: null,
            salaryCurrency: null,
            salaryInterval: null,
            description: "Excerpt.",
            skills: ["Go"],
            site: "linkedin",
            datePosted: new Date().toISOString(),
            jobLevel: null,
            companyIndustry: null,
            latitude: null,
            longitude: null,
          },
        ],
        totalCount: 1,
        limit: 10,
        offset: 0,
        hasMore: false,
      },
    },
    { type: "finish-step" },
    { type: "start-step" },
    { type: "text-start", id: "text-1" },
    { type: "text-delta", id: "text-1", delta: "Here is one job." },
    { type: "text-end", id: "text-1" },
    { type: "finish-step" },
    { type: "finish" },
  ];
  const body = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  await page.unroute("**/api/ai/chat");
  await page.route("**/api/ai/chat", (route) =>
    route.request().method() !== "POST"
      ? route.fallback()
      : route.fulfill({
          status: 200,
          headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
          body,
        })
  );
}

test.describe("Authenticated — job detail panel", () => {
  test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });

  let jobId: number;
  let title: string;
  let saved: string | null;

  test.beforeAll(async () => {
    jobId = (await seededJobIds())[0]!;
    const [job] = await db
      .select({ title: jobs.title, description: jobs.description })
      .from(jobs)
      .where(eq(jobs.id, jobId))
      .limit(1);
    title = job!.title;
    saved = job!.description;
    await db.update(jobs).set({ description: DESCRIPTION }).where(eq(jobs.id, jobId));
  });

  test.afterAll(async () => {
    await db.update(jobs).set({ description: saved }).where(eq(jobs.id, jobId));
  });

  test("renders the description's Markdown and sanitized HTML", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      await stubSearch(page, { id: jobId, title });
      // The canvas's own first load must not replace the chat's result afterwards.
      const initialJobs = page.waitForResponse((res) => res.url().includes("/api/jobs/search"), { timeout: 20_000 });
      await page.goto("/dashboard");
      await initialJobs;
      await page.locator("#chat-input").fill("Find this job");
      await page.getByRole("button", { name: "Send message" }).click();
      await expect(page.getByText("Here is one job.")).toBeVisible();
      const details = page.getByRole("button", { name: `View ${title} details` }).first();
      await expect(details).toBeVisible();
      await details.click();

      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("heading", { name: "About", exact: true })).toBeVisible();
      await expect(dialog.locator(".prose")).toHaveCSS("font-size", "14px");
      const link = dialog.getByRole("link", { name: "tools", exact: true });
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(dialog.getByRole("listitem").filter({ hasText: /^Go$/ })).toBeVisible();
      await expect(dialog.getByRole("listitem").filter({ hasText: /^Rust$/ })).toBeVisible();
      await expect(dialog.getByText("HTML part")).toBeVisible();
      await expect(dialog.locator("script")).toHaveCount(0);
      await expect(dialog).not.toContainText("**");
      await expect(dialog).not.toContainText("](");
      expect(await page.evaluate(() => (window as { __xss?: number }).__xss)).toBeUndefined();
    });
  });
});
