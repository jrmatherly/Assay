import { describe, it, expect, beforeAll, afterAll, beforeEach } from "@jest/globals";
import * as postgresModule from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@ever-hust/db/schema";
import { runCleanup, type CleanupDatabase } from "./cleanup";

/**
 * Opt-in: the inbound-mail retention rule against a real Postgres. Same database as the job-store
 * test (`JOBS_SYNC_IT_DATABASE_URL`, a pushed throwaway `*_it` / `*_test` one); it inserts and
 * deletes only its own users (ids starting `cim-`, which cascade to their mail and applications)
 * and jobs (external ids starting `cim-`). Skipped when unset.
 */

type Sql = import("postgres").Sql;
const postgres = ((postgresModule as unknown as { default?: unknown }).default ??
  postgresModule) as unknown as (url: string, options?: Record<string, unknown>) => Sql;

const url = process.env.JOBS_SYNC_IT_DATABASE_URL;
const dbName = url ? new URL(url).pathname.replace(/^\//, "") : "";
const enabled = Boolean(url) && /(_it|_test)$/.test(dbName);
const suite = enabled ? describe : describe.skip;

const NOW = new Date("2026-12-11T03:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);

suite("inbound mail retention against Postgres (opt-in)", () => {
  let client: Sql;
  let db: CleanupDatabase;
  let accounts: Record<string, number>;

  const cleanUp = async () => {
    await client`DELETE FROM users WHERE id LIKE 'cim-%'`;
    await client`DELETE FROM jobs WHERE external_id LIKE 'cim-%'`;
  };

  const job = async (name: string) =>
    (
      await client<Array<{ id: number }>>`
        INSERT INTO jobs (external_id, site, title) VALUES (${`cim-${name}`}, 'greenhouse', ${name}) RETURNING id`
    )[0]!.id;

  const application = (userId: string, jobId: number, stage: string, status = "submitted") =>
    client`INSERT INTO applications (user_id, job_id, status, pipeline_stage)
      VALUES (${userId}, ${jobId}, ${status}, ${stage})`;

  const mail = (
    subject: string,
    row: {
      userId?: string;
      direction?: string;
      createdAt: Date;
      sentAt?: Date | null;
      receivedAt?: Date | null;
      jobId?: number | null;
    },
  ) => {
    const userId = row.userId ?? "cim-a";
    const sentAt = row.sentAt === undefined ? row.createdAt : row.sentAt;
    // Null by default, as on rows stored before the column existed.
    const receivedAt = row.receivedAt ?? null;
    return client`INSERT INTO email_messages (user_id, account_id, message_id, direction, subject, job_id, sent_at, received_at, created_at)
      VALUES (${userId}, ${accounts[userId]!}, ${`<${subject}@cim.test>`}, ${row.direction ?? "inbound"}, ${subject},
        ${row.jobId ?? null}, ${sentAt?.toISOString() ?? null}, ${receivedAt?.toISOString() ?? null}, ${row.createdAt.toISOString()})`;
  };

  const remaining = async () =>
    (await client<Array<{ subject: string }>>`
      SELECT subject FROM email_messages WHERE user_id LIKE 'cim-%' ORDER BY subject`).map((r) => r.subject);

  beforeAll(() => {
    client = postgres(url!, { prepare: false, max: 2, onnotice: () => {} });
    db = drizzle(client, { schema }) as unknown as CleanupDatabase;
  });

  afterAll(async () => {
    await cleanUp();
    await client?.end({ timeout: 5 });
  });

  beforeEach(async () => {
    await cleanUp();
    accounts = {};
    for (const id of ["cim-a", "cim-b"]) {
      await client`INSERT INTO users (id, email, name) VALUES (${id}, ${`${id}@cim.test`}, ${id})`;
      accounts[id] = (
        await client<Array<{ id: number }>>`
          INSERT INTO email_accounts (user_id, email, username, imap_host, smtp_host)
          VALUES (${id}, ${`${id}@cim.test`}, ${id}, 'imap.cim.test', 'smtp.cim.test') RETURNING id`
      )[0]!.id;
    }
  });

  it("deletes what decision 2 expires and keeps the rest, in every mode", async () => {
    const interviewing = await job("interviewing");
    const rejected = await job("rejected");
    const withdrawn = await job("withdrawn");
    const failedApply = await job("failed-apply");
    const otherUsers = await job("other-users");
    await application("cim-a", interviewing, "interviewing");
    await application("cim-a", rejected, "rejected");
    await application("cim-a", withdrawn, "withdrawn");
    await application("cim-a", failedApply, "interviewing", "failed");
    await application("cim-b", otherUsers, "interviewing");

    await mail("del-181-days-no-job", { createdAt: daysAgo(181) });
    await mail("keep-179-days", { createdAt: daysAgo(179) });
    await mail("keep-400-days-open-application", { createdAt: daysAgo(400), jobId: interviewing });
    await mail("del-400-days-application-rejected", { createdAt: daysAgo(400), jobId: rejected });
    await mail("del-400-days-application-withdrawn", { createdAt: daysAgo(400), jobId: withdrawn });
    await mail("del-400-days-application-failed", { createdAt: daysAgo(400), jobId: failedApply });
    await mail("del-400-days-another-users-application", { createdAt: daysAgo(400), jobId: otherUsers });
    await mail("keep-outbound-400-days", { createdAt: daysAgo(400), direction: "outbound" });
    await mail("del-181-days-future-sent-at", { createdAt: daysAgo(181), sentAt: new Date(NOW.getTime() + 365 * DAY) });
    await mail("del-181-days-null-sent-at", { createdAt: daysAgo(181), sentAt: null });
    // The server's received time counts, never the sender's Date header.
    await mail("keep-received-recently-old-sent-at", { createdAt: daysAgo(10), sentAt: daysAgo(400), receivedAt: daysAgo(10) });
    await mail("del-received-181-days-recent-sent-at", { createdAt: daysAgo(1), sentAt: daysAgo(1), receivedAt: daysAgo(181) });
    await mail("del-181-days-future-received-at", { createdAt: daysAgo(181), receivedAt: new Date(NOW.getTime() + 365 * DAY) });
    // A row stored before received_at existed keeps the old rule: the earlier of sent_at and created_at.
    await mail("del-null-received-at-old-sent-at", { createdAt: daysAgo(10), sentAt: daysAgo(400) });

    const result = await runCleanup({ envMode: "off", db, now: NOW, batchSize: 2 });

    // CI shares this database with other suites, and the rule deletes every expired inbound row in
    // it, so the counts are a floor; which cim- rows survive is the exact check.
    expect(result).toMatchObject({ mode: "off", skipped: true, inboxMail: { truncated: false } });
    expect(result.deletedInboxMail).toBeGreaterThanOrEqual(10);
    expect(result.inboxMail?.deleted).toBe(result.deletedInboxMail);
    expect(await remaining()).toEqual([
      "keep-179-days",
      "keep-400-days-open-application",
      "keep-outbound-400-days",
      "keep-received-recently-old-sent-at",
    ]);
  });

  it("deletes under dry-run too, and the guarded job rules pass against the pushed schema", async () => {
    await mail("del-200-days", { createdAt: daysAgo(200) });
    const result = await runCleanup({ envMode: "dry-run", db, now: NOW });
    expect(result.mode).toBe("dry-run");
    expect(result.deletedInboxMail).toBeGreaterThanOrEqual(1);
    expect(result.deletedJobs).toBe(0);
    expect(await remaining()).toEqual([]);
  });

  it("mail kept by an open application expires once the application closes", async () => {
    const j = await job("closes");
    await application("cim-a", j, "screening");
    await mail("old", { createdAt: daysAgo(300), jobId: j });
    await runCleanup({ envMode: "off", db, now: NOW });
    expect(await remaining()).toEqual(["old"]);
    await client`UPDATE applications SET pipeline_stage = 'rejected' WHERE job_id = ${j}`;
    expect((await runCleanup({ envMode: "off", db, now: NOW })).deletedInboxMail).toBeGreaterThanOrEqual(1);
    expect(await remaining()).toEqual([]);
  });

  it("clears the suggestion whose email it deleted", async () => {
    const j = await job("suggested");
    await application("cim-a", j, "screening");
    await mail("suggests", { createdAt: daysAgo(300), jobId: j });
    await client`UPDATE applications SET pipeline_stage = 'rejected', suggested_stage = 'offer',
      suggested_email_id = (SELECT id FROM email_messages WHERE subject = 'suggests' AND user_id = 'cim-a')
      WHERE job_id = ${j}`;
    await runCleanup({ envMode: "off", db, now: NOW });
    const [app] = await client<Array<{ suggested_stage: string | null; suggested_email_id: number | null }>>`
      SELECT suggested_stage, suggested_email_id FROM applications WHERE job_id = ${j}`;
    expect(app).toEqual({ suggested_stage: null, suggested_email_id: null });
  });
});
