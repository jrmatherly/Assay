import { after, type NextResponse } from "next/server";
import { BATCH_EVAL_MAX_CONCURRENCY, checkAutoEvaluationLimit, checkEvaluationLimit } from "@ever-hust/ai";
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

/**
 * Evaluates the user's top unscored Best for me jobs after the response, only when
 * `preferences.autoEvaluateBestForMe` is true (Settings → Best for me). Every job counts against
 * the automatic cap (`checkAutoEvaluationLimit`) and, without paid access, against the daily
 * evaluation limit the chat uses. Both are spent when a job is picked, not when it succeeds.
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
    const { rows, autoEvaluate } = await selectBestForMe(userId, {
      limit: BATCH_EVAL_MAX_CONCURRENCY,
      offset: 0,
      unscoredOnly: true,
    });
    if (!autoEvaluate) return apiSuccess({ started: false, reason: "off" });
    if (rows.length === 0) return apiSuccess({ started: false, reason: "nothing" });

    const { isActive: paid } = await checkSubscription(userId);
    const jobIds: number[] = [];
    for (const { id } of rows) {
      if (!(await checkAutoEvaluationLimit(userId)).allowed) break;
      if (!paid && !(await checkEvaluationLimit(userId)).allowed) break;
      jobIds.push(id);
    }
    if (jobIds.length === 0) return apiSuccess({ started: false, reason: "limit" });

    inFlight.set(userId, jobIds);
    after(() =>
      runBatchEvaluate({ userId, jobIds })
        .catch((err: unknown) => {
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
