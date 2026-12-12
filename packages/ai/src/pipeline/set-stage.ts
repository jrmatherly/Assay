import { db, applications } from "@ever-hust/db";
import { and, eq, isNotNull, ne } from "drizzle-orm";
import type { PipelineStage } from "./stages";

const SUGGESTION_CLEARED = { suggestedStage: null, suggestedEmailId: null };

/** WHERE clause for a suggestion of `stage` that is still pending. A failed application has none. */
function pendingSuggestion(stage: PipelineStage) {
  return and(
    eq(applications.suggestedStage, stage),
    isNotNull(applications.suggestedEmailId),
    ne(applications.status, "failed"),
  );
}

/**
 * The one writer of `pipelineStage`: sets the stage and clears any pending suggestion in the
 * same UPDATE, so a suggestion never outlives a stage change. With `onlyIfSuggested` it applies
 * only a stage that is still the pending suggestion. True when a row changed.
 */
export async function setApplicationStage(
  userId: string,
  applicationId: number,
  stage: PipelineStage,
  opts?: { onlyIfSuggested?: boolean },
): Promise<boolean> {
  const now = new Date();
  const rows = await db
    .update(applications)
    .set({
      pipelineStage: stage,
      stageChangedAt: now,
      updatedAt: now,
      ...SUGGESTION_CLEARED,
    })
    .where(
      and(
        eq(applications.id, applicationId),
        eq(applications.userId, userId),
        opts?.onlyIfSuggested ? pendingSuggestion(stage) : undefined,
      ),
    )
    .returning({ id: applications.id });
  return rows.length > 0;
}

/** Clears a pending suggestion of `stage` and changes nothing else. True when a row changed. */
export async function declineStageSuggestion(
  userId: string,
  applicationId: number,
  stage: PipelineStage,
): Promise<boolean> {
  const rows = await db
    .update(applications)
    .set(SUGGESTION_CLEARED)
    .where(
      and(
        eq(applications.id, applicationId),
        eq(applications.userId, userId),
        pendingSuggestion(stage),
      ),
    )
    .returning({ id: applications.id });
  return rows.length > 0;
}
