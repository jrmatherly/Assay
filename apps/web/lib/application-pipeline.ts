import type { InboxCategory, InboxClassification } from "@ever-hust/ai";
import { db, applications } from "@ever-hust/db";
import { and, desc, eq, ne } from "drizzle-orm";

export type PipelineStage =
  | "saved"
  | "applied"
  | "screening"
  | "interviewing"
  | "offer"
  | "rejected"
  | "withdrawn";

/**
 * Map an inbound email category to the next pipeline stage, advance-only:
 * - rejection → rejected (terminal signal, always wins unless already terminal)
 * - offer → offer
 * - interview/scheduling → interviewing (only from earlier stages)
 * Returns null when nothing should change.
 */
export function nextStageFor(current: PipelineStage, category: InboxCategory): PipelineStage | null {
  if (category === "rejection") {
    return current === "rejected" || current === "withdrawn" ? null : "rejected";
  }
  // Don't move out of terminal/offer stages (rejection handled above).
  if (current === "rejected" || current === "withdrawn" || current === "offer") return null;
  if (category === "offer") return "offer";
  if (category === "interview" || category === "scheduling") {
    return current === "saved" || current === "applied" || current === "screening"
      ? "interviewing"
      : null;
  }
  return null;
}

/** The stage a stored email suggests: only a high-confidence label that moves the stage. */
export function suggestedStageFor(
  current: PipelineStage,
  classification: InboxClassification | null,
): PipelineStage | null {
  if (classification?.confidence !== "high") return null;
  return nextStageFor(current, classification.category);
}

/**
 * Stores the stage a newly stored email suggests on the user's newest application for its job
 * that has not failed. Writes only the two suggestion columns, with a compare-and-set on the stage
 * it read, so a stage changed meanwhile gets no suggestion. Returns the stage it wrote, else null.
 * Never throws: the sync must not stop or skip mail over a suggestion.
 */
export async function suggestStageFromEmail(
  userId: string,
  jobId: number | null,
  emailMessageId: number,
  classification: InboxClassification | null,
  receivedAt: Date | null,
): Promise<PipelineStage | null> {
  if (jobId === null || classification === null) return null;
  try {
    const [app] = await db
      .select({ id: applications.id, pipelineStage: applications.pipelineStage, createdAt: applications.createdAt })
      .from(applications)
      .where(and(eq(applications.userId, userId), eq(applications.jobId, jobId), ne(applications.status, "failed")))
      .orderBy(desc(applications.createdAt), desc(applications.id))
      .limit(1);
    if (!app) return null;
    // Mail from before the application (a first sync reads 180 days back) suggests nothing.
    if (receivedAt && receivedAt.getTime() < app.createdAt.getTime()) return null;
    const stage = suggestedStageFor(app.pipelineStage, classification);
    if (!stage) return null;
    const rows = await db
      .update(applications)
      .set({ suggestedStage: stage, suggestedEmailId: emailMessageId })
      .where(and(eq(applications.id, app.id), eq(applications.pipelineStage, app.pipelineStage)))
      .returning({ id: applications.id });
    return rows.length > 0 ? stage : null;
  } catch (err) {
    // A Drizzle error's message holds the query's values: log the code only.
    const e = err as { cause?: { code?: unknown }; name?: unknown } | null;
    console.warn(`[inbox-sync] suggestion for email ${emailMessageId}: ${String(e?.cause?.code ?? e?.name ?? "unknown")}`);
    return null;
  }
}
