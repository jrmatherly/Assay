import { asc, count, isNull, sql } from "drizzle-orm";
import { db as defaultDb, jobs, type Database } from "@ever-hust/db";
import { deriveWorkMode } from "../work-mode";
import { deadlineFrom } from "./errors";

export const BACKFILL_WORK_MODE_BATCH_SIZE = 1_000;

export interface BackfillWorkModeResult {
  updated: number;
  /** Rows still without a work mode; call again until 0. */
  remaining: number;
}

/**
 * Fills `jobs.work_mode` on rows stored before the column existed, from their stored posting
 * (behind `POST /api/cron/backfill-work-mode`, run once after the deploy). Writes only `work_mode`
 * and `is_remote` (= `work_mode = 'remote'`), never `updated_at`: cleanup's 90-day rule and the
 * sync's stale-source check read it as "last seen". Idempotent: it reads only rows still null.
 */
export async function runBackfillWorkMode(
  opts: { batchSize?: number; budgetMs?: number; database?: Database } = {},
): Promise<BackfillWorkModeResult> {
  const { batchSize = BACKFILL_WORK_MODE_BATCH_SIZE, budgetMs, database = defaultDb } = opts;
  const deadline = deadlineFrom(Date.now(), budgetMs);
  let updated = 0;

  for (;;) {
    const rows = await database
      .select({
        id: jobs.id,
        title: jobs.title,
        locationCity: jobs.locationCity,
        locationState: jobs.locationState,
        locationCountry: jobs.locationCountry,
        description: jobs.description,
        // A row with work_mode null was written by the old ingest, so is_remote is still the posting's isRemote.
        isRemote: jobs.isRemote,
        workFromHomeType: sql<string | null>`${jobs.rawData}->>'workFromHomeType'`,
      })
      .from(jobs)
      .where(isNull(jobs.workMode))
      .orderBy(asc(jobs.id))
      .limit(batchSize);
    if (rows.length === 0) break;

    const values = rows.map((r) => {
      const mode = deriveWorkMode({
        ...r,
        locationText: [r.locationCity, r.locationState, r.locationCountry].filter(Boolean).join(", "),
      });
      return sql`(${r.id}::integer, ${mode}::text)`;
    });
    const result = await database.execute(sql`
      UPDATE jobs SET work_mode = v.mode, is_remote = (v.mode = 'remote')
      FROM (VALUES ${sql.join(values, sql`, `)}) AS v(id, mode)
      WHERE jobs.id = v.id AND jobs.work_mode IS NULL`);
    // Rows a running sync filled first are skipped by the guard, so count what the UPDATE wrote.
    updated += (result as { count?: number }).count ?? rows.length;

    if (rows.length < batchSize || Date.now() >= deadline) break;
  }

  const [left] = await database.select({ n: count() }).from(jobs).where(isNull(jobs.workMode));
  return { updated, remaining: left?.n ?? 0 };
}
