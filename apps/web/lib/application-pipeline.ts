import type { InboxCategory } from "@ever-hust/ai";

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
