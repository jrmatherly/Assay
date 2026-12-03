import { db as defaultDb } from "@ever-hust/db";
import { sql, type SQL } from "drizzle-orm";
import { CronWorkError } from "./errors";
import type { AlertFrequency } from "./job-alerts";

/** One lock per alert frequency: the daily and weekly schedules both fire at 08:00 on Mondays. */
export type EmailRunLockName = `job-alerts/${AlertFrequency}` | "follow-up-nudges";

/**
 * Sets the idle-transaction timeout off for this transaction (the lock transaction sits idle while
 * the run works on other connections) and tries every lock. Sorted keys give every run the same
 * order, so two runs that share names cannot deadlock.
 */
export function emailRunLockSql(names: readonly EmailRunLockName[]): SQL {
  const keys = [...new Set(names.map((name) => `email-run/${name}`))].sort();
  const locks = keys.map((key) => sql`pg_try_advisory_xact_lock(hashtext('ever-hust'), hashtext(${key}::text))`);
  return sql`select set_config('idle_in_transaction_session_timeout', '0', true), (${sql.join(locks, sql` and `)}) as locked`;
}

function lockAcquired(result: unknown): boolean {
  const rows = Array.isArray(result) ? result : ((result as { rows?: unknown[] } | null)?.rows ?? []);
  return (rows[0] as { locked?: unknown } | undefined)?.locked === true;
}

/**
 * Runs `work` while holding transaction-scoped advisory locks for `names`, released on commit or
 * rollback when `work` settles. A run that finds a lock held throws {@link CronWorkError} with
 * status 409 and `work` never runs, so two overlapping runs cannot both send.
 */
export async function withEmailRunLock<T>(
  names: readonly EmailRunLockName[],
  work: () => Promise<T>,
  database: Pick<typeof defaultDb, "transaction"> = defaultDb,
): Promise<T> {
  if (names.length === 0) throw new Error("withEmailRunLock needs at least one lock name");
  return database.transaction(async (tx) => {
    if (!lockAcquired(await tx.execute(emailRunLockSql(names)))) {
      throw new CronWorkError(
        `Another email run is in progress (advisory lock held: ${names.join(", ")}); nothing was sent.`,
        { skipped: "locked" },
        409,
      );
    }
    return work();
  });
}
