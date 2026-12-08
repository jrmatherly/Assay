import { asc, count, gt, notExists, sql } from "drizzle-orm";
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

export interface RewriteSearchTermsResult {
  /** Rows inserted or changed; a row whose terms and keys were already current is not written. */
  written: number;
  /** Batches whose pending-list flush failed; the rows they wrote stay. */
  flushFailures: number;
  /** The last job id read; send it back as `cursor` to continue. */
  cursor: number;
  /** True once the walk reached the last job. */
  done: boolean;
}

interface FillSearchTermsOptions {
  batchSize?: number;
  budgetMs?: number;
  database?: Database;
}

const withoutTerms = notExists(
  sql`(select 1 from ${jobSearchTerms} where ${jobSearchTerms.id} = ${jobs.id})`,
);

/**
 * Fill mode (the default) writes `job_search_terms` for jobs that have no row (jobs stored before
 * the table existed, or whose sync-side write failed), then deletes rows whose job is gone. It reads
 * only jobs without a row and never overwrites one the sync wrote meanwhile.
 *
 * Rewrite mode recomputes the row of every job with `id > cursor`, in id order, until its budget,
 * writing only rows whose terms or keys changed (after a tokenizer change). Resumable from any
 * cursor. A sync that changes a job between its read and its upsert can lose to the older content,
 * so run it between sync runs.
 *
 * Behind `POST /api/cron/fill-search-terms`. Never writes `jobs`. Both modes are idempotent.
 */
export function runFillSearchTerms(opts?: FillSearchTermsOptions & { mode?: "fill" }): Promise<FillSearchTermsResult>;
export function runFillSearchTerms(
  opts: FillSearchTermsOptions & { mode: "rewrite"; cursor?: number },
): Promise<RewriteSearchTermsResult>;
export function runFillSearchTerms(
  opts: FillSearchTermsOptions & { mode?: "fill" | "rewrite"; cursor?: number },
): Promise<FillSearchTermsResult | RewriteSearchTermsResult>;
export async function runFillSearchTerms(
  opts: FillSearchTermsOptions & { mode?: "fill" | "rewrite"; cursor?: number } = {},
): Promise<FillSearchTermsResult | RewriteSearchTermsResult> {
  const { batchSize = FILL_SEARCH_TERMS_BATCH_SIZE, budgetMs, database = defaultDb } = opts;
  const deadline = deadlineFrom(Date.now(), budgetMs);
  let written = 0;
  let flushFailures = 0;
  const writeBatch = async (ids: number[], onConflict: "skip" | "rewrite") => {
    const wrote = await writeSearchTermsFor(database, ids, onConflict);
    written += wrote;
    if (wrote === 0) return;
    try {
      await flushSearchTermsPendingFor(database);
    } catch (err) {
      flushFailures++;
      console.error("[fill-search-terms] flushing the search indexes' pending lists failed:", err);
    }
  };

  if (opts.mode === "rewrite") {
    let cursor = opts.cursor ?? 0;
    for (;;) {
      const batch = await database.select({ id: jobs.id }).from(jobs).where(gt(jobs.id, cursor)).orderBy(asc(jobs.id)).limit(batchSize);
      if (batch.length > 0) {
        await writeBatch(batch.map((r) => r.id), "rewrite");
        cursor = batch[batch.length - 1]!.id;
      }
      if (batch.length < batchSize) return { written, flushFailures, cursor, done: true };
      if (Date.now() >= deadline) return { written, flushFailures, cursor, done: false };
    }
  }

  for (;;) {
    const batch = await database.select({ id: jobs.id }).from(jobs).where(withoutTerms).orderBy(asc(jobs.id)).limit(batchSize);
    if (batch.length === 0) break;
    await writeBatch(batch.map((r) => r.id), "skip");
    if (batch.length < batchSize || Date.now() >= deadline) break;
  }

  const pruned = await database
    .delete(jobSearchTerms)
    .where(notExists(sql`(select 1 from ${jobs} where ${jobs.id} = ${jobSearchTerms.id})`))
    .returning({ id: jobSearchTerms.id });
  const [left] = await database.select({ n: count() }).from(jobs).where(withoutTerms);
  return { written, pruned: pruned.length, remaining: left?.n ?? 0, flushFailures };
}
