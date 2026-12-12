// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { db, users, emailAccounts, emailMessages } from "@ever-hust/db";
import { eq } from "drizzle-orm";
import { test, expect } from "../helpers/rate-limit";
import { PAGE_FLOW_TEST_TIMEOUT_MS, retryOnceAfterRateLimit } from "../helpers/rate-limit";
import { seededJobIds } from "../seeded-jobs";

const MESSAGE_ID = "<e2e-inbox-thread@hust.test>";
const SUBJECT = "Interview invitation: E2E inbox thread";

test.use({
  storageState: "tests/e2e/.auth/user.json",
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});

let createdAccountId: number | null = null;

// One inbound message linked to a seeded job, so the thread header shows the job link beside its actions.
test.beforeAll(async () => {
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.email, "e2e.tester@hust.test")).limit(1);
  const [jobId] = await seededJobIds();
  // A sync a day ahead keeps the page from starting an IMAP sync on open.
  const [created] = await db
    .insert(emailAccounts)
    .values({
      userId: user!.id,
      email: "e2e.tester@hust.test",
      username: "e2e.tester@hust.test",
      imapHost: "imap.invalid",
      smtpHost: "smtp.invalid",
      lastSyncedAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    })
    .onConflictDoNothing()
    .returning({ id: emailAccounts.id });
  createdAccountId = created?.id ?? null;
  const [account] = await db.select({ id: emailAccounts.id }).from(emailAccounts).where(eq(emailAccounts.userId, user!.id));
  await db
    .insert(emailMessages)
    .values({
      userId: user!.id,
      accountId: account!.id,
      messageId: MESSAGE_ID,
      threadKey: "e2e inbox thread",
      direction: "inbound",
      category: "interview",
      jobId,
      fromAddr: "recruiting@hust.test",
      toAddrs: "e2e.tester@hust.test",
      subject: SUBJECT,
      bodyText: "We would like to schedule an interview.",
      sentAt: new Date(),
    })
    .onConflictDoNothing();
});

test.afterAll(async () => {
  await db.delete(emailMessages).where(eq(emailMessages.messageId, MESSAGE_ID));
  if (createdAccountId !== null) await db.delete(emailAccounts).where(eq(emailAccounts.id, createdAccountId));
});

test.describe("Authenticated — inbox thread on a phone", () => {
  test.describe.configure({ timeout: PAGE_FLOW_TEST_TIMEOUT_MS });

  test("the header's actions stay on screen beside the job link", async ({ page }) => {
    await retryOnceAfterRateLimit(page, async () => {
      await page.goto("/inbox");
      await page.getByRole("button", { name: new RegExp(`^${SUBJECT}`) }).click();
      await expect(page.getByRole("heading", { name: SUBJECT })).toBeVisible();
      await expect(page.getByRole("link", { name: / at / })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("button", { name: "Draft with AI" })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("button", { name: "Reply", exact: true })).toBeInViewport({ ratio: 1 });
    });
  });
});
