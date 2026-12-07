import { describe, it, expect, beforeAll, afterAll, beforeEach } from "@jest/globals";
import * as postgresModule from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@ever-hust/db/schema";
import type { Database } from "@ever-hust/db";
import { runBackfillWorkMode } from "./backfill-work-mode";

/**
 * Opt-in: the backfill against a real Postgres. Same database as the job-store test
 * (`JOBS_SYNC_IT_DATABASE_URL`, a pushed throwaway `*_it` / `*_test` one); it inserts and deletes
 * only its own rows (external ids starting `bwm-`). Skipped when unset.
 */

type Sql = import("postgres").Sql;
const postgres = ((postgresModule as unknown as { default?: unknown }).default ??
  postgresModule) as unknown as (url: string, options?: Record<string, unknown>) => Sql;

const url = process.env.JOBS_SYNC_IT_DATABASE_URL;
const dbName = url ? new URL(url).pathname.replace(/^\//, "") : "";
const enabled = Boolean(url) && /(_it|_test)$/.test(dbName);
const suite = enabled ? describe : describe.skip;

const SEEN = "2026-10-01T00:00:00.000Z";

suite("runBackfillWorkMode against Postgres (opt-in)", () => {
  let client: Sql;
  let db: Database;

  const insert = (id: string, row: { isRemote: boolean; raw: Record<string, unknown>; title?: string; description?: string }) =>
    client`
      INSERT INTO jobs (external_id, site, title, description, is_remote, raw_data, updated_at, work_mode)
      VALUES (${`bwm-${id}`}, 'greenhouse', ${row.title ?? `Engineer ${id}`}, ${row.description ?? null},
        ${row.isRemote}, ${JSON.stringify(row.raw)}::jsonb, ${SEEN}, NULL)`;

  const stored = async () =>
    Object.fromEntries(
      (
        await client<Array<{ external_id: string; work_mode: string | null; is_remote: boolean; untouched: boolean }>>`
          SELECT external_id, work_mode, is_remote, updated_at = ${SEEN} AS untouched
          FROM jobs WHERE external_id LIKE 'bwm-%'`
      ).map((r) => [r.external_id.slice(4), r]),
    );

  beforeAll(() => {
    client = postgres(url!, { prepare: false, max: 2, onnotice: () => {} });
    db = drizzle(client, { schema }) as unknown as Database;
  });

  afterAll(async () => {
    await client`DELETE FROM jobs WHERE external_id LIKE 'bwm-%'`;
    await client?.end({ timeout: 5 });
  });

  beforeEach(async () => {
    await client`DELETE FROM jobs WHERE external_id LIKE 'bwm-%'`;
    // Rows another test left unfilled would count in `remaining`.
    await client`UPDATE jobs SET work_mode = 'unknown' WHERE work_mode IS NULL`;
    await insert("hybrid", { isRemote: true, raw: { workFromHomeType: "Hybrid", isRemote: true } });
    await insert("remote", { isRemote: false, raw: { workFromHomeType: "Remote" } });
    await insert("text", { isRemote: false, raw: {}, description: "We offer a hybrid work model in Berlin." });
    await insert("flagged", { isRemote: true, raw: { isRemote: true } });
    await insert("none", { isRemote: false, raw: {} });
  });

  it("fills each work mode from the stored posting, keeps is_remote equal to it, and never touches updated_at", async () => {
    expect(await runBackfillWorkMode({ database: db })).toEqual({ updated: 5, remaining: 0 });
    const rows = await stored();
    expect(Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, [r.work_mode, r.is_remote]]))).toEqual({
      hybrid: ["hybrid", false],
      remote: ["remote", true],
      text: ["hybrid", false],
      flagged: ["remote", true],
      none: ["unknown", false],
    });
    for (const r of Object.values(rows)) expect(r.untouched).toBe(true);
  });

  it("is idempotent", async () => {
    await runBackfillWorkMode({ database: db });
    expect(await runBackfillWorkMode({ database: db })).toEqual({ updated: 0, remaining: 0 });
  });

  it("stops at its budget and reports what is left", async () => {
    const result = await runBackfillWorkMode({ database: db, batchSize: 1, budgetMs: 0 });
    expect(result.updated).toBe(1);
    expect(result.remaining).toBe(4);
  });
});
