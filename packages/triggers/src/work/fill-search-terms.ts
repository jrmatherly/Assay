import { asc, count, notExists, sql } from "drizzle-orm";
import { db as defaultDb, jobs, jobSearchTerms, type Database } from "@ever-hust/db";
import { flushSearchTermsPendingFor, writeSearchTermsFor } from "../ingest/job-store";
import { deadlineFrom } from "./errors";

export const FILL_SEARCH_TERMS_BATCH_SIZE = 1_000;

export interface FillSearchTermsResult {
  written: number;
  /** Side rows deleted because their job is gone. */
  pruned: number;
  /** Jobs still without a side row; call again until 0. */
  remaining: number;
  /** Batches whose pending-list flush failed; the rows they wrote stay. */
  flushFailures: number;
}

const withoutTerms = notExists(
  sql`(select 1 from ${jobSearchTerms} where ${jobSearchTerms.id} = ${jobs.id})`,
);

/**
 * Writes `job_search_terms` for jobs that have no row (jobs stored before the table existed, or
 * whose sync-side write failed), then deletes rows whose job is gone (behind
 * `POST /api/cron/fill-search-terms`). Never writes `jobs`. Idempotent: it reads only jobs
 * without a row and never overwrites one the sync wrote meanwhile.
 */
export async function runFillSearchTerms(
  opts: { batchSize?: number; budgetMs?: number; database?: Database } = {},
): Promise<FillSearchTermsResult> {
  const { batchSize = FILL_SEARCH_TERMS_BATCH_SIZE, budgetMs, database = defaultDb } = opts;
  const deadline = deadlineFrom(Date.now(), budgetMs);
  let written = 0;
  let flushFailures = 0;

  for (;;) {
    const batch = await database.select({ id: jobs.id }).from(jobs).where(withoutTerms).orderBy(asc(jobs.id)).limit(batchSize);
    if (batch.length === 0) break;
    const wrote = await writeSearchTermsFor(database, batch.map((r) => r.id), "skip");
    written += wrote;
    if (wrote > 0) {
      try {
        await flushSearchTermsPendingFor(database);
      } catch (err) {
        flushFailures++;
        console.error("[fill-search-terms] flushing the search indexes' pending lists failed:", err);
      }
    }
    if (batch.length < batchSize || Date.now() >= deadline) break;
  }

  const pruned = await database
    .delete(jobSearchTerms)
    .where(notExists(sql`(select 1 from ${jobs} where ${jobs.id} = ${jobSearchTerms.id})`))
    .returning({ id: jobSearchTerms.id });
  const [left] = await database.select({ n: count() }).from(jobs).where(withoutTerms);
  return { written, pruned: pruned.length, remaining: left?.n ?? 0, flushFailures };
}
