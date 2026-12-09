import { db, evaluations, jobs, users } from "@ever-hust/db";
import { evaluationInputColumns, evaluationInputFingerprint } from "@ever-hust/ai";
import { and, eq } from "drizzle-orm";
import type { SavedEvaluation } from "@/components/canvas/saved-evaluation";

/**
 * `userId`'s stored evaluation of `jobId`, or null when there is none. `stale` says it was scored
 * on other profile inputs than the user's current ones (null when they can't be read), the same
 * rule as Best for me's `fitStale`.
 */
export async function loadSavedEvaluation(userId: string, jobId: number): Promise<SavedEvaluation | null> {
  const [row] = await db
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
  if (!row) return null;

  const [current] = await db.select({ ...evaluationInputColumns }).from(users).where(eq(users.id, userId));
  const scoredWith = (row.blocks as { inputFingerprint?: string } | null)?.inputFingerprint ?? null;
  const stale = current ? scoredWith !== evaluationInputFingerprint(current) : null;

  return { ...row, updatedAt: row.updatedAt.toISOString(), stale };
}
