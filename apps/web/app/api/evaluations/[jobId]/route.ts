import { db, evaluations, jobs, users } from "@ever-hust/db";
import { evaluationInputColumns, evaluationInputFingerprint } from "@ever-hust/ai";
import { eq, and } from "drizzle-orm";
import type { NextResponse } from "next/server";
import { requireSessionUser } from "../../../../lib/get-session-user";
import { applyRateLimit } from "../../../../lib/rate-limit";
import { apiSuccess, apiError, apiBadRequest } from "../../../../lib/api-response";
import { parsePositiveIntId } from "../../../../lib/id-param";

// GET /api/evaluations/[jobId] — fetch THIS user's persisted job-fit evaluation (spec #3).
// Read-only; the evaluation is produced + persisted by the evaluateJob AI tool. `stale` says it was
// scored on other profile inputs than the user's current ones (null when they can't be read),
// the same rule as Best for me's `fitStale`.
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
    const rows = await db
      .select({
        jobId: evaluations.jobId,
        score: evaluations.score,
        score5: evaluations.score5,
        band: evaluations.band,
        jobFamily: evaluations.jobFamily,
        archetype: evaluations.archetype,
        dimensions: evaluations.dimensions,
        blocks: evaluations.blocks,
        recommendation: evaluations.recommendation,
        updatedAt: evaluations.updatedAt,
        jobTitle: jobs.title,
        companyName: jobs.companyName,
      })
      .from(evaluations)
      .innerJoin(jobs, eq(jobs.id, evaluations.jobId))
      .where(and(eq(evaluations.userId, userId), eq(evaluations.jobId, jobId)))
      .limit(1);

    const row = rows[0];
    if (!row) return apiError("No evaluation found for this job", 404);

    const [current] = await db.select({ ...evaluationInputColumns }).from(users).where(eq(users.id, userId));
    const scoredWith = (row.blocks as { inputFingerprint?: string } | null)?.inputFingerprint ?? null;
    const stale = current ? scoredWith !== evaluationInputFingerprint(current) : null;

    return apiSuccess({ evaluation: { ...row, stale } });
  } catch (err) {
    console.error(
      "[api/evaluations] GET failed:",
      err instanceof Error ? err.message : err
    );
    return apiError("Failed to load evaluation");
  }
}
