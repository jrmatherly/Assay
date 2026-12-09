import type { NextResponse } from "next/server";
import { requireSessionUser } from "../../../../lib/get-session-user";
import { applyRateLimit } from "../../../../lib/rate-limit";
import { apiSuccess, apiError, apiBadRequest } from "../../../../lib/api-response";
import { parsePositiveIntId } from "../../../../lib/id-param";
import { loadSavedEvaluation } from "../../../../lib/saved-evaluation";

// GET /api/evaluations/[jobId] — fetch THIS user's persisted job-fit evaluation (spec #3), with
// `stale` (see loadSavedEvaluation). Read-only; the evaluation is produced + persisted by the
// evaluateJob AI tool.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ jobId: string }> }
) {
  let user;
  try {
    user = await requireSessionUser();
  } catch (response) {
    return response as NextResponse;
  }
  const userId = user.id;

  const rateLimited = applyRateLimit(userId, "authenticated");
  if (rateLimited) return rateLimited;

  const { jobId: jobIdRaw } = await params;
  const jobId = parsePositiveIntId(jobIdRaw);
  if (jobId === null) {
    return apiBadRequest("Invalid job id");
  }

  try {
    const evaluation = await loadSavedEvaluation(userId, jobId);
    if (!evaluation) return apiError("No evaluation found for this job", 404);
    return apiSuccess({ evaluation });
  } catch (err) {
    console.error(
      "[api/evaluations] GET failed:",
      err instanceof Error ? err.message : err
    );
    return apiError("Failed to load evaluation");
  }
}
