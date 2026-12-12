import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import {
  applications,
  db,
  emailAccounts,
  emailMessages,
  jobs,
  userJobs,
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

// The disconnect route reads the signed-in user from here.
let mockSessionUserId = "";
jest.mock("../get-session-user", () => ({
  requireSessionUser: async () => ({ id: mockSessionUserId }),
}));

import {
  declineStageSuggestion,
  setApplicationStage,
} from "@ever-hust/ai/pipeline/set-stage";
import { suggestStageFromEmail } from "../application-pipeline";
import { DELETE as disconnectMailbox } from "../../app/api/inbox/account/route";
import { GET as listApplications } from "../../app/api/user/applications/route";

const LONG_AGO = new Date("2020-01-01T00:00:00Z");
const HIGH = (category: "interview" | "rejection" | "application" | "offer") =>
  ({ category, confidence: "high" }) as const;

/** Backends of this database that wait on a lock. */
async function lockWaiters(): Promise<number> {
  const rows = (await db.execute(
    sql`SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`,
  )) as unknown as Array<{ n: number }>;
  return rows[0]!.n;
}

async function untilLockWaiters(n: number): Promise<void> {
  const deadline = Date.now() + 15_000;
  while ((await lockWaiters()) < n) {
    if (Date.now() > deadline) throw new Error(`expected ${n} backends to wait on a lock`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

suite("stage suggestions against Postgres (opt-in)", () => {
  const savedDatabaseUrl = env.DATABASE_URL;
  let userId = "";
  let jobId = 0;
  let emailA = 0;
  let emailB = 0;
  let appId = 0;
  let accountId = 0;
  // Users and jobs a test adds beyond the seeded ones, deleted after it.
  let extraUsers: string[] = [];
  let extraJobs: number[] = [];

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
    extraUsers = [];
    extraJobs = [];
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
    accountId = account!.id;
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
    for (const id of extraUsers) await db.delete(users).where(eq(users.id, id));
    for (const id of extraJobs) await db.delete(jobs).where(eq(jobs.id, id));
  });

  /** A further application for the seeded user and job. */
  async function addApplication(values: {
    createdAt: Date;
    status?: "pending" | "failed";
  }): Promise<number> {
    const [added] = await db
      .insert(applications)
      .values({ userId, jobId, pipelineStage: "applied", ...values })
      .returning({ id: applications.id });
    return added!.id;
  }

  async function suggestionOf(id: number) {
    const [found] = await db
      .select({
        suggestedStage: applications.suggestedStage,
        suggestedEmailId: applications.suggestedEmailId,
      })
      .from(applications)
      .where(eq(applications.id, id));
    return found!;
  }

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

    it("a failed application has no pending suggestion to approve or decline", async () => {
      await suggest("interviewing", emailA);
      await db.update(applications).set({ status: "failed" }).where(eq(applications.id, appId));
      const before = await row();

      expect(await setApplicationStage(userId, appId, "interviewing", { onlyIfSuggested: true })).toBe(false);
      expect(await declineStageSuggestion(userId, appId, "interviewing")).toBe(false);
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
  describe("suggestStageFromEmail", () => {
    it("writes only the suggestion columns, and a later email replaces it", async () => {
      const before = await row();

      expect(
        await suggestStageFromEmail(userId, jobId, emailA, HIGH("interview"), null),
      ).toBe("interviewing");
      expect(await row()).toEqual({
        ...before,
        suggestedStage: "interviewing",
        suggestedEmailId: emailA,
      });

      expect(
        await suggestStageFromEmail(userId, jobId, emailB, HIGH("rejection"), null),
      ).toBe("rejected");
      expect(await row()).toMatchObject({
        pipelineStage: "applied",
        suggestedStage: "rejected",
        suggestedEmailId: emailB,
      });
    });

    it("an email that suggests nothing leaves the pending suggestion alone", async () => {
      await suggestStageFromEmail(userId, jobId, emailB, HIGH("rejection"), null);

      expect(
        await suggestStageFromEmail(userId, jobId, emailA, HIGH("application"), null),
      ).toBeNull();
      expect(
        await suggestStageFromEmail(
          userId,
          jobId,
          emailA,
          { category: "offer", confidence: "medium" },
          null,
        ),
      ).toBeNull();
      expect(await row()).toMatchObject({
        suggestedStage: "rejected",
        suggestedEmailId: emailB,
      });
    });

    it("writes nothing without a job or a label", async () => {
      const before = await row();

      expect(
        await suggestStageFromEmail(userId, null, emailA, HIGH("interview"), null),
      ).toBeNull();
      expect(await suggestStageFromEmail(userId, jobId, emailA, null, null)).toBeNull();
      expect(await row()).toEqual(before);
    });

    it("suggests nothing for a job that is only favorited", async () => {
      const [favorite] = await db
        .insert(jobs)
        .values({
          externalId: `stage-sugg-it-fav-${userId}`,
          site: "it",
          title: "Designer",
          companyName: "Acme",
          applyUrl: "https://jobs.example.test/apply",
        })
        .returning({ id: jobs.id });
      extraJobs.push(favorite!.id);
      await db
        .insert(userJobs)
        .values({ userId, jobId: favorite!.id, status: "favorited" });

      expect(
        await suggestStageFromEmail(userId, favorite!.id, emailA, HIGH("interview"), null),
      ).toBeNull();
    });

    it("suggests nothing from mail received before the application", async () => {
      const before = await row();
      const created = (
        await db
          .select({ createdAt: applications.createdAt })
          .from(applications)
          .where(eq(applications.id, appId))
      )[0]!.createdAt;

      expect(
        await suggestStageFromEmail(
          userId,
          jobId,
          emailA,
          HIGH("interview"),
          new Date(created.getTime() - 60_000),
        ),
      ).toBeNull();
      expect(await row()).toEqual(before);

      // No received time: the guard is skipped.
      expect(
        await suggestStageFromEmail(userId, jobId, emailA, HIGH("interview"), null),
      ).toBe("interviewing");
    });

    it("goes to the newest application that has not failed", async () => {
      const failedNewer = await addApplication({
        createdAt: new Date(Date.now() + 60_000),
        status: "failed",
      });

      await suggestStageFromEmail(userId, jobId, emailA, HIGH("interview"), null);
      expect((await row()).suggestedStage).toBe("interviewing");
      expect((await suggestionOf(failedNewer)).suggestedStage).toBeNull();

      const activeNewer = await addApplication({
        createdAt: new Date(Date.now() + 30_000),
      });
      await suggestStageFromEmail(userId, jobId, emailB, HIGH("rejection"), null);
      expect(await suggestionOf(activeNewer)).toEqual({
        suggestedStage: "rejected",
        suggestedEmailId: emailB,
      });
      expect((await row()).suggestedEmailId).toBe(emailA);
    });

    it("writes nothing when the stage changes between its read and its write", async () => {
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let held!: () => void;
      const holding = new Promise<void>((resolve) => (held = resolve));
      const holder = db.transaction(async (tx) => {
        await tx
          .select({ id: applications.id })
          .from(applications)
          .where(eq(applications.id, appId))
          .for("update");
        held();
        await released;
        await tx
          .update(applications)
          .set({ pipelineStage: "interviewing" })
          .where(eq(applications.id, appId));
      });
      await Promise.race([holding, holder]);

      let suggesting: Promise<unknown> = Promise.resolve();
      try {
        suggesting = suggestStageFromEmail(
          userId,
          jobId,
          emailA,
          HIGH("interview"),
          null,
        );
        await untilLockWaiters(1);
      } finally {
        // Always let the holder commit, or its row lock outlives a failed test.
        release();
        await holder;
      }

      expect(await suggesting).toBeNull();
      expect(await row()).toMatchObject({
        pipelineStage: "interviewing",
        suggestedStage: null,
        suggestedEmailId: null,
      });
    });
  });

  describe("disconnecting the mailbox", () => {
    it("clears a suggested stage whose email went, and only the user's", async () => {
      await suggest("interviewing", emailA);

      // Another user with a pending suggestion, and one whose email already went.
      const other = `${userId}-other`;
      extraUsers.push(other);
      await db.insert(users).values({
        id: other,
        email: `${other}@example.test`,
        name: "Other",
      });
      const [otherAccount] = await db
        .insert(emailAccounts)
        .values({
          userId: other,
          email: `${other}@example.test`,
          username: other,
          imapHost: "imap.example.test",
          smtpHost: "smtp.example.test",
        })
        .returning({ id: emailAccounts.id });
      const [otherEmail] = await db
        .insert(emailMessages)
        .values({
          userId: other,
          accountId: otherAccount!.id,
          messageId: `<other-${other}@example.test>`,
          direction: "inbound",
          jobId,
          subject: "Other",
        })
        .returning({ id: emailMessages.id });
      const [pending, orphan] = await db
        .insert(applications)
        .values([
          {
            userId: other,
            jobId,
            suggestedStage: "offer" as const,
            suggestedEmailId: otherEmail!.id,
          },
          { userId: other, jobId, suggestedStage: "offer" as const },
        ])
        .returning({ id: applications.id });

      mockSessionUserId = userId;
      const res = await disconnectMailbox();
      expect(res.status).toBe(200);

      expect(
        await db.select().from(emailAccounts).where(eq(emailAccounts.id, accountId)),
      ).toEqual([]);
      expect(await suggestionOf(appId)).toEqual({
        suggestedStage: null,
        suggestedEmailId: null,
      });
      expect(await suggestionOf(pending!.id)).toEqual({
        suggestedStage: "offer",
        suggestedEmailId: otherEmail!.id,
      });
      expect((await suggestionOf(orphan!.id)).suggestedStage).toBe("offer");
      expect(
        await db
          .select({ id: applications.id })
          .from(applications)
          .where(eq(applications.userId, userId)),
      ).toHaveLength(1);
    });
  });
  describe("GET /api/user/applications", () => {
    type Listed = {
      id: number;
      suggestion: { stage: string; emailMessageId: number; subject: string | null } | null;
    };
    async function list(): Promise<{ applications: Listed[]; total: number }> {
      mockSessionUserId = userId;
      const res = await listApplications(
        new Request("http://localhost/api/user/applications"),
      );
      expect(res.status).toBe(200);
      return res.json();
    }

    it("shows a pending suggestion first, with its email's subject cut to 200 characters as text", async () => {
      const hostile = `<img src=x onerror=alert(1)>${"a".repeat(2000)}`;
      await db
        .update(emailMessages)
        .set({ subject: hostile })
        .where(eq(emailMessages.id, emailA));
      await suggest("interviewing", emailA);
      // A later-updated application with nothing pending.
      const [newer] = await db
        .insert(applications)
        .values({ userId, jobId, updatedAt: new Date() })
        .returning({ id: applications.id });

      const body = await list();
      expect(body.total).toBe(2);
      expect(body.applications.map((a) => a.id)).toEqual([appId, newer!.id]);
      expect(body.applications[0]!.suggestion).toEqual({
        stage: "interviewing",
        emailMessageId: emailA,
        subject: hostile.slice(0, 200),
      });
      expect(body.applications[1]!.suggestion).toBeNull();
    });

    it("repairs an emoji the 200-character cut splits", async () => {
      await db
        .update(emailMessages)
        .set({ subject: `${"a".repeat(199)}😀b` })
        .where(eq(emailMessages.id, emailA));
      await suggest("interviewing", emailA);

      const body = await list();
      expect(body.applications[0]!.suggestion!.subject).toBe(`${"a".repeat(199)}�`);
    });

    it("shows no suggestion on an application that failed after it was suggested", async () => {
      await suggest("interviewing", emailA);
      await db.update(applications).set({ status: "failed" }).where(eq(applications.id, appId));

      const body = await list();
      expect(body.applications[0]!.suggestion).toBeNull();
    });

    it("shows no suggestion once its email is deleted", async () => {
      await suggest("interviewing", emailA);
      await db.delete(emailMessages).where(eq(emailMessages.id, emailA));

      const body = await list();
      expect(body.total).toBe(1);
      expect(body.applications[0]!.suggestion).toBeNull();
    });
  });
});
