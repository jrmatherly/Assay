import { after, type NextResponse } from "next/server";
import {
  BATCH_EVAL_MAX_CONCURRENCY,
  checkAutoEvaluationLimit,
  checkEvaluationLimit,
  peekAutoEvaluationLimit,
  peekEvaluationLimit,
} from "@ever-hust/ai";
import { runBatchEvaluate } from "@ever-hust/triggers/work";
import { requireSessionUser } from "../../../../../lib/get-session-user";
import { applyRateLimit } from "../../../../../lib/rate-limit";
import { apiSuccess, apiError } from "../../../../../lib/api-response";
import { selectBestForMe } from "../../../../../lib/best-for-me";
import { checkSubscription } from "../../../../../lib/subscription-gate";

// The running job ids per user, so a second open follows the same run.
// shortcut: per pod, like the in-memory limiters; a second pod may pick the same jobs (the
// evaluation upsert keeps one row each). Move to Redis with them.
const inFlight = new Map<string, number[]>();

const FAILED_TTL_MS = 24 * 60 * 60 * 1000;

// Jobs whose automatic evaluation failed in the last day, per user, so a reopen does not spend
// tokens on them again. 24 hours, matching the limits' sliding windows.
// shortcut: per pod, like `inFlight`; another pod retries them. Move to Redis with the limiters.
const failedToday = new Map<string, { ids: Set<number>; until: number }>();

function failedIds(userId: string): number[] {
  const entry = failedToday.get(userId);
  if (!entry) return [];
  if (entry.until <= Date.now()) {
    failedToday.delete(userId);
    return [];
  }
  return [...entry.ids];
}

/** Records the failed and aborted jobs of a partial run, read by shape (see `work/errors.ts`). */
function rememberFailures(userId: string, err: unknown) {
  const details = (err as { cronDetails?: unknown } | null)?.cronDetails as
    | { failed?: unknown; interrupted?: unknown }
    | null
    | undefined;
  const ids: number[] = [];
  const pick = (list: unknown, keep: (item: { jobId?: unknown; status?: unknown }) => boolean) => {
    if (!Array.isArray(list)) return;
    for (const item of list as { jobId?: unknown; status?: unknown }[]) {
      if (item && typeof item.jobId === "number" && keep(item)) ids.push(item.jobId);
    }
  };
  pick(details?.failed, () => true);
  pick(details?.interrupted, (item) => item.status === "aborted");
  if (ids.length === 0) return;
  failedToday.set(userId, { ids: new Set([...failedIds(userId), ...ids]), until: Date.now() + FAILED_TTL_MS });
}

/**
 * Evaluates the user's top unscored Best for me jobs after the response, only when
 * `preferences.autoEvaluateBestForMe` is true (Settings → Best for me). Every job counts against
 * the automatic cap (`checkAutoEvaluationLimit`) and, without paid access, against the daily
 * evaluation limit the chat uses. Both limits are peeked first and only the jobs that start are
 * spent, when picked, not when they succeed. Jobs that failed in the last day are skipped.
 * `runBatchEvaluate` bills each evaluation as the chat's tool calls are billed.
 */
export async function POST() {
  let user;
  try {
    user = await requireSessionUser();
  } catch (response) {
    return response as NextResponse;
  }
  const userId = user.id;

  const rateLimited = applyRateLimit(userId, "authenticated");
  if (rateLimited) return rateLimited;

  // Marked before the first await, so two requests at once cannot both start a run.
  const running = inFlight.get(userId);
  if (running) return apiSuccess({ started: false, reason: "in_flight", jobIds: running });
  inFlight.set(userId, []);
  let scheduled = false;
  try {
    const excludeIds = failedIds(userId);
    const { rows, autoEvaluate } = await selectBestForMe(userId, {
      limit: BATCH_EVAL_MAX_CONCURRENCY,
      offset: 0,
      unscoredOnly: true,
      ...(excludeIds.length > 0 ? { excludeIds } : {}),
    });
    if (!autoEvaluate) return apiSuccess({ started: false, reason: "off" });
    if (rows.length === 0) return apiSuccess({ started: false, reason: "nothing" });

    const { isActive: paid } = await checkSubscription(userId);
    const n = Math.min(
      rows.length,
      (await peekAutoEvaluationLimit(userId)).remaining,
      paid ? Infinity : (await peekEvaluationLimit(userId)).remaining,
    );
    const jobIds: number[] = [];
    // Still checked per job: a chat evaluation may spend a free token between the peek and here,
    // so the free limit goes first and a refusal there wastes no automatic token.
    for (const { id } of rows.slice(0, n)) {
      if (!paid && !(await checkEvaluationLimit(userId)).allowed) break;
      if (!(await checkAutoEvaluationLimit(userId)).allowed) break;
      jobIds.push(id);
    }
    if (jobIds.length === 0) return apiSuccess({ started: false, reason: "limit" });

    inFlight.set(userId, jobIds);
    after(() =>
      runBatchEvaluate({ userId, jobIds })
        .catch((err: unknown) => {
          rememberFailures(userId, err);
          // CronWorkError (a partial run) or CronInputError (402, 404) carry a status; never the job text.
          console.error(
            "[best-for-me] auto-evaluate failed:",
            err instanceof Error ? err.message : String(err),
            (err as { cronStatus?: number } | null)?.cronStatus,
          );
        })
        .finally(() => inFlight.delete(userId)),
    );
    scheduled = true;
    return apiSuccess({ started: true, jobIds }, { status: 202 });
  } catch (err) {
    console.error("[api/user/recommended-jobs/evaluate] POST failed:", err instanceof Error ? err.message : err);
    return apiError("Failed to start evaluation");
  } finally {
    if (!scheduled) inFlight.delete(userId);
  }
}
