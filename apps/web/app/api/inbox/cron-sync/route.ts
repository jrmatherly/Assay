import { db, emailAccounts } from "@ever-hust/db";
import { asc, eq } from "drizzle-orm";
import { apiSuccess, apiError } from "../../../../lib/api-response";
import { syncAccount } from "../../../../lib/inbox-sync";
import { verifyCronRequest } from "../../../../lib/cron-auth";
import { CRON_ACCOUNT_BUDGET_MS, CRON_RUN_BUDGET_MS } from "../../../../lib/inbox-limits";

export const maxDuration = 300;

/**
 * POST — background sync of ALL connected mailboxes. Guarded by CRON_SECRET
 * (Authorization: Bearer <secret> or x-cron-secret) through the shared cron guard:
 * constant-time comparison, fail closed (503) when CRON_SECRET is unset in
 * production, open when it is unset in local dev. Called by the Trigger.dev
 * schedule (or any external cron).
 *
 * Every attempt writes updatedAt, so ordering by it runs the longest-waiting mailbox first, and
 * one that fails every hour moves to the back. No account starts after CRON_RUN_BUDGET_MS; one
 * started then stops its walk CRON_ACCOUNT_BUDGET_MS later, inside maxDuration.
 */
export async function POST(req: Request) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const start = Date.now();
  try {
    const accounts = await db
      .select()
      .from(emailAccounts)
      .where(eq(emailAccounts.status, "connected"))
      .orderBy(asc(emailAccounts.updatedAt))
      .limit(2000);

    let synced = 0;
    let stored = 0;
    let failed = 0;
    let skipped = 0;
    // Sequential to bound concurrent IMAP connections.
    for (const account of accounts) {
      if (Date.now() - start >= CRON_RUN_BUDGET_MS) {
        skipped++;
        continue;
      }
      const r = await syncAccount(account.userId, account, { deadline: Date.now() + CRON_ACCOUNT_BUDGET_MS });
      if (r.error && r.fetched === 0 && r.stored === 0) failed++;
      else {
        synced++;
        stored += r.stored;
      }
    }
    return apiSuccess({ accounts: accounts.length, synced, stored, failed, skipped });
  } catch (err) {
    console.error("[api/inbox/cron-sync] failed:", err instanceof Error ? err.message : err);
    return apiError("Cron sync failed");
  }
}
