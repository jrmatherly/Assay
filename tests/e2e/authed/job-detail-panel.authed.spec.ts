// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { type Page } from "@playwright/test";
import { test, expect } from "../helpers/rate-limit";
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

/** Put the job on the dashboard with a stubbed chat search and open its detail panel. */
async function openPanel(page: Page, job: { id: number; title: string }, phone = false) {
  await stubSearch(page, job);
  // The canvas's own first load must not replace the chat's result afterwards.
  const initialJobs = page.waitForResponse((res) => res.url().includes("/api/jobs/search"), { timeout: 20_000 });
  await page.goto("/dashboard");
  await initialJobs;
  // On phones the chat is a slide-over, and the dev-only devtools button covers "Open chat".
  if (phone) await page.getByRole("button", { name: "Open chat" }).dispatchEvent("click");
  const input = page.locator("#chat-input").filter({ visible: true });
  await input.fill("Find this job");
  await page.getByRole("button", { name: "Send message" }).filter({ visible: true }).click();
  await expect(page.getByText("Here is one job.").filter({ visible: true })).toBeVisible();
  if (phone) await page.getByRole("button", { name: "Close chat" }).click();
  const details = page.getByRole("button", { name: `View ${job.title} details` }).first();
  await expect(details).toBeVisible();
  await details.click();
  return page.getByRole("dialog");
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
      const dialog = await openPanel(page, { id: jobId, title });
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

const LONG_TITLE = "Senior Staff Platform Reliability Engineer, Distributed Infrastructure and Developer Tooling";
const LONG_DESCRIPTION = [
  "## About the role",
  ...Array.from({ length: 8 }, (_, i) => `Paragraph ${i + 1}: you will run the systems that keep every team shipping, every day of the week.`),
  "## Requirements",
  "- Go",
  "- Kubernetes",
  "- The last requirement",
].join("\n\n");

// 667×375 is a landscape phone: wide enough for `sm`, too short for the 50vh tab panel.
for (const viewport of [{ width: 375, height: 667 }, { width: 320, height: 568 }, { width: 667, height: 375 }]) {
  test.describe(`Authenticated — job detail panel at ${viewport.width} px`, () => {
    test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });
    test.use({ viewport, hasTouch: true, isMobile: true });

    let jobId: number;
    let saved: Partial<typeof jobs.$inferSelect>;

    test.beforeAll(async () => {
      jobId = (await seededJobIds())[0]!;
      const [job] = await db
        .select({
          title: jobs.title,
          companyName: jobs.companyName,
          description: jobs.description,
          salaryMin: jobs.salaryMin,
          salaryMax: jobs.salaryMax,
          salaryCurrency: jobs.salaryCurrency,
          salaryInterval: jobs.salaryInterval,
          jobType: jobs.jobType,
          jobLevel: jobs.jobLevel,
        })
        .from(jobs)
        .where(eq(jobs.id, jobId))
        .limit(1);
      saved = job!;
      await db
        .update(jobs)
        .set({
          title: LONG_TITLE,
          companyName: "Acme Interplanetary Logistics and Orbital Freight Holdings International",
          description: LONG_DESCRIPTION,
          salaryMin: "180000",
          salaryMax: "240000",
          salaryCurrency: "USD",
          salaryInterval: "yearly",
          jobType: ["fulltime", "contract"],
          jobLevel: "Senior",
        })
        .where(eq(jobs.id, jobId));
    });

    test.afterAll(async () => {
      await db.update(jobs).set(saved).where(eq(jobs.id, jobId));
    });

    test("the panel fits the screen and its whole description is reachable", async ({ page }) => {
      await retryOnceAfterRateLimit(page, async () => {
        const dialog = await openPanel(page, { id: jobId, title: LONG_TITLE }, true);
        await expect(dialog.getByRole("heading", { name: "About the role" })).toBeVisible();
        const { scrollWidth, clientWidth } = await dialog.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
        expect(scrollWidth).toBeLessThanOrEqual(clientWidth);

        const box = (await dialog.boundingBox())!;
        for (const inner of [dialog.getByRole("link", { name: /full page/ }), dialog.getByText("$180,000 - $240,000 /yearly")]) {
          const b = (await inner.boundingBox())!;
          expect(b.x).toBeGreaterThanOrEqual(box.x);
          expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width);
        }

        // A wheel scrolls only what a user can scroll; a script could also scroll an overflow-hidden box.
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        const last = dialog.getByRole("listitem").filter({ hasText: "The last requirement" });
        await expect(async () => {
          await page.mouse.wheel(0, 2000);
          await expect(last).toBeInViewport({ timeout: 500 });
        }).toPass();

        // Scrolled to the end, the close button is still on screen and closes the panel.
        const close = dialog.getByRole("button", { name: "Close", exact: true });
        await expect(close).toBeInViewport({ ratio: 1 });
        const closeBox = (await close.boundingBox())!;
        expect(closeBox.width).toBeGreaterThanOrEqual(44);
        expect(closeBox.height).toBeGreaterThanOrEqual(44);
        // The description scrolls under the button: it must stay on top (nothing later covers it) and be opaque, or the
        // text shows through it. The background and opacity checks are the ones that failed before the fix.
        const cover = await close.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          const style = getComputedStyle(el);
          return { onTop: !!top && el.contains(top), background: style.backgroundColor, opacity: style.opacity };
        });
        expect(cover.onTop).toBe(true);
        // Chromium writes any alpha below 1 as rgba(…) or with " / ", so this rejects translucent as well as transparent.
        expect(cover.background).not.toMatch(/^transparent$|^rgba\(|\//);
        expect(cover.opacity).toBe("1");
        await close.click();
        await expect(dialog).toBeHidden();
      });
    });
  });
}
