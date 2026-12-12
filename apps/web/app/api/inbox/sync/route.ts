import type { NextResponse } from "next/server";
import { requireNonGuestUser } from "../../../../lib/get-session-user";
import { applyRateLimit } from "../../../../lib/rate-limit";
import { apiSuccess, apiError, apiBadRequest } from "../../../../lib/api-response";
import { loadAccount } from "../../../../lib/inbox";
import { syncAccount } from "../../../../lib/inbox-sync";
import { ON_DEMAND_BUDGET_MS } from "../../../../lib/inbox-limits";

// The walk stops at ON_DEMAND_BUDGET_MS, which leaves time for the chunk in progress and the account update.
export const maxDuration = 60;

/** POST — pull recent INBOX messages over IMAP and store them (on demand). */
export async function POST() {
  let user;
  try {
    user = await requireNonGuestUser();
  } catch (response) {
    return response as NextResponse;
  }
  const rl = applyRateLimit(user.id, "authenticated");
  if (rl) return rl;

  const account = await loadAccount(user.id);
  if (!account) return apiError("No email account connected", 400);

  const result = await syncAccount(user.id, account, { deadline: Date.now() + ON_DEMAND_BUDGET_MS });
  if (result.error && result.fetched === 0 && result.stored === 0) {
    if (result.refusal) {
      const { message, transient } = result.refusal;
      return transient ? apiError(message, 503) : apiBadRequest(message);
    }
    if (result.error === "encryption not configured") {
      return apiError("Email encryption is not configured on the server.", 500);
    }
    return apiError("Failed to sync your mailbox. Check your connection settings.");
  }
  return apiSuccess({ fetched: result.fetched, stored: result.stored });
}
