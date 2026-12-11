"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@ever-hust/ui/button";
import { STAGE_LABELS, type PipelineStage } from "@ever-hust/ai/pipeline/stages";

export type SuggestionResult = "approved" | "declined" | "stale";

/**
 * One suggested stage for one application. The request names the stage shown,
 * so the server refuses it (409) when the suggestion changed since this render.
 */
export function StageSuggestion({
  applicationId,
  stage,
  jobLabel,
  reason,
  describedBy,
  onResolved,
}: {
  applicationId: number;
  stage: PipelineStage;
  jobLabel?: string;
  reason?: string;
  /** Id of the element naming this card's application, so each group's buttons are told apart. */
  describedBy?: string;
  onResolved: (result: SuggestionResult) => void;
}) {
  const [pending, setPending] = useState(false);
  const label = STAGE_LABELS[stage];
  const textId = useId();

  async function decide(action: "approve" | "decline") {
    setPending(true);
    try {
      const res = await fetch(`/api/user/applications/${applicationId}/suggestion`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, stage }),
      });
      if (res.status === 409) {
        toast.error("This suggestion changed. Showing the latest.");
        onResolved("stale");
      } else if (!res.ok) {
        toast.error("Could not update the application");
      } else {
        toast.success(action === "approve" ? `Moved to ${label}` : "Suggestion dismissed");
        onResolved(action === "approve" ? "approved" : "declined");
      }
    } catch {
      toast.error("Could not update the application");
    } finally {
      setPending(false);
    }
  }

  return (
    <div
      role="group"
      aria-label="Suggested stage change"
      aria-describedby={describedBy ?? (jobLabel ? textId : undefined)}
      className="mt-3 rounded-md border bg-muted p-3"
    >
      <p id={textId} className="text-sm font-medium">
        {jobLabel ? `Suggested update for ${jobLabel}: move to ${label}` : `Suggested update: move to ${label}`}
      </p>
      {reason && <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{reason}</p>}
      <div className="mt-2 flex items-center gap-2">
        <Button size="sm" className="h-7 text-xs" disabled={pending} onClick={() => decide("approve")}>Approve</Button>
        <Button size="sm" variant="outline" className="h-7 text-xs" disabled={pending} onClick={() => decide("decline")}>Decline</Button>
      </div>
    </div>
  );
}
