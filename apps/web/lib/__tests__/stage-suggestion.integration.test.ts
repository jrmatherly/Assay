import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  applications,
  db,
  emailAccounts,
  emailMessages,
  jobs,
  users,
} from "@ever-hust/db";

/**
 * Opt-in integration test for stage suggestions against a REAL Postgres: every stage change
 * clears a pending suggestion in the same UPDATE, and Approve and Decline act only on the stage
 * that is still pending.
 *
 *   APPLY_JOB_IT_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55442/hust_it
 *
 * The database must be a throwaway one whose name ends in `_it` or `_test` (the test inserts and
 * deletes users, jobs and mail); the schema must already be pushed (`DATABASE_URL=… pnpm db:push`).
 * Skipped when unset.
 */

// Read through a plain record: these are test-only settings, not Turborepo build inputs.
const env = process.env as Record<string, string | undefined>;
const url = env.APPLY_JOB_IT_DATABASE_URL;
const dbName = url ? new URL(url).pathname.replace(/^\//, "") : "";
const enabled = Boolean(url) && /(_it|_test)$/.test(dbName);
const suite = enabled ? describe : describe.skip;

// `postgres` is CommonJS (`export =`). The db client imports it as a default export, which the
// app's build resolves (esModuleInterop) but Jest does not: give the function a `default` so the
// real client connects.
jest.mock("postgres", () => {
  const actual = jest.requireActual("postgres");
  return Object.assign(actual, { default: actual });
});

import {
  declineStageSuggestion,
  setApplicationStage,
} from "@ever-hust/ai/pipeline/set-stage";

const LONG_AGO = new Date("2020-01-01T00:00:00Z");

suite("stage suggestions against Postgres (opt-in)", () => {
  const savedDatabaseUrl = env.DATABASE_URL;
  let userId = "";
  let jobId = 0;
  let emailA = 0;
  let emailB = 0;
  let appId = 0;

  beforeAll(() => {
    // The db client is a lazy singleton: it reads DATABASE_URL on first use, which is below.
    env.DATABASE_URL = url;
  });

  afterAll(async () => {
    await (
      db as unknown as { $client: { end: () => Promise<void> } }
    ).$client.end();
    if (savedDatabaseUrl === undefined) delete env.DATABASE_URL;
    else env.DATABASE_URL = savedDatabaseUrl;
  });

  beforeEach(async () => {
    const suffix = randomBytes(6).toString("hex");
    userId = `stage-sugg-it-${suffix}`;
    await db.insert(users).values({
      id: userId,
      email: `${userId}@example.test`,
      name: "Stage Suggestion IT",
    });
    const [job] = await db
      .insert(jobs)
      .values({
        externalId: `stage-sugg-it-${suffix}`,
        site: "it",
        title: "Staff Engineer",
        companyName: "Acme",
        applyUrl: "https://jobs.example.test/apply",
      })
      .returning({ id: jobs.id });
    jobId = job!.id;
    const [account] = await db
      .insert(emailAccounts)
      .values({
        userId,
        email: `${userId}@example.test`,
        username: userId,
        imapHost: "imap.example.test",
        smtpHost: "smtp.example.test",
      })
      .returning({ id: emailAccounts.id });
    const [a, b] = await db
      .insert(emailMessages)
      .values(
        ["A", "B"].map((name) => ({
          userId,
          accountId: account!.id,
          messageId: `<${name}-${suffix}@example.test>`,
          direction: "inbound" as const,
          jobId,
          subject: `Email ${name}`,
        })),
      )
      .returning({ id: emailMessages.id });
    emailA = a!.id;
    emailB = b!.id;
    const [app] = await db
      .insert(applications)
      .values({
        userId,
        jobId,
        pipelineStage: "applied",
        stageChangedAt: LONG_AGO,
        updatedAt: LONG_AGO,
      })
      .returning({ id: applications.id });
    appId = app!.id;
  });

  afterEach(async () => {
    // Cascades to the user's mail account, mail and applications.
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(jobs).where(eq(jobs.id, jobId));
  });

  async function suggest(
    stage: "interviewing" | "offer",
    emailId: number,
  ): Promise<void> {
    await db
      .update(applications)
      .set({ suggestedStage: stage, suggestedEmailId: emailId })
      .where(eq(applications.id, appId));
  }

  async function row() {
    const [found] = await db
      .select({
        pipelineStage: applications.pipelineStage,
        stageChangedAt: applications.stageChangedAt,
        updatedAt: applications.updatedAt,
        suggestedStage: applications.suggestedStage,
        suggestedEmailId: applications.suggestedEmailId,
      })
      .from(applications)
      .where(eq(applications.id, appId));
    return found!;
  }

  describe("setApplicationStage", () => {
    it("sets the stage and clears a pending suggestion in one write", async () => {
      await suggest("interviewing", emailA);

      expect(await setApplicationStage(userId, appId, "screening")).toBe(true);

      const after = await row();
      expect(after.pipelineStage).toBe("screening");
      expect(after.stageChangedAt.getTime()).toBeGreaterThan(LONG_AGO.getTime());
      expect(after.suggestedStage).toBeNull();
      expect(after.suggestedEmailId).toBeNull();
    });

    it("changes nothing for another user's id", async () => {
      await suggest("interviewing", emailA);
      const before = await row();

      expect(
        await setApplicationStage(`${userId}-other`, appId, "screening"),
      ).toBe(false);

      expect(await row()).toEqual(before);
    });

    it("with onlyIfSuggested, applies only the pending stage", async () => {
      await suggest("interviewing", emailA);
      const before = await row();

      expect(
        await setApplicationStage(userId, appId, "offer", {
          onlyIfSuggested: true,
        }),
      ).toBe(false);
      expect(await row()).toEqual(before);

      expect(
        await setApplicationStage(userId, appId, "interviewing", {
          onlyIfSuggested: true,
        }),
      ).toBe(true);
      expect(await row()).toMatchObject({
        pipelineStage: "interviewing",
        suggestedStage: null,
        suggestedEmailId: null,
      });

      // Nothing pending any more.
      expect(
        await setApplicationStage(userId, appId, "interviewing", {
          onlyIfSuggested: true,
        }),
      ).toBe(false);
    });

    it("a suggestion whose email was deleted is no longer pending", async () => {
      await suggest("interviewing", emailA);
      await db.delete(emailMessages).where(eq(emailMessages.id, emailA));

      expect((await row()).suggestedEmailId).toBeNull();
      expect(
        await setApplicationStage(userId, appId, "interviewing", {
          onlyIfSuggested: true,
        }),
      ).toBe(false);
      expect((await row()).pipelineStage).toBe("applied");
    });
  });

  describe("declineStageSuggestion", () => {
    it("clears the pending suggestion and leaves the stage", async () => {
      await suggest("interviewing", emailB);
      const before = await row();

      expect(await declineStageSuggestion(userId, appId, "interviewing")).toBe(
        true,
      );
      expect(await row()).toEqual({
        ...before,
        suggestedStage: null,
        suggestedEmailId: null,
      });

      expect(await declineStageSuggestion(userId, appId, "interviewing")).toBe(
        false,
      );
    });

    it("refuses a stage that is not the pending one", async () => {
      await suggest("interviewing", emailB);

      expect(await declineStageSuggestion(userId, appId, "offer")).toBe(false);
      expect(await row()).toMatchObject({
        suggestedStage: "interviewing",
        suggestedEmailId: emailB,
      });
    });
  });
});
