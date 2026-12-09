"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Button } from "@ever-hust/ui/button";
import { useChatContext } from "@/components/chat/chat-context";
import { evaluatePrompt } from "@/lib/evaluate-prompt";
import { timeAgo } from "@/lib/format-date";
import type { EvaluationView } from "./evaluation-card";

// Its own chunk, but rendered on the server too, so the job page's evaluation is in the first HTML
// and nothing below it moves when the chunk loads.
const EvaluationCard = dynamic(() => import("./evaluation-card").then((mod) => mod.EvaluationCard));

/** `GET /api/evaluations/[jobId]`'s evaluation: the stored result, when it was scored, and whether it is stale. */
export type SavedEvaluation = EvaluationView & { updatedAt: string; stale: boolean | null };

/**
 * The signed-in user's saved evaluation of `jobId`, read from the database (no model call). Null
 * while loading, and when there is none, the user is signed out or the request fails. A null
 * `jobId` pauses it and keeps the last result, so a closing panel doesn't blank out.
 */
export function useSavedEvaluation(jobId: number | null): SavedEvaluation | null {
  const [loaded, setLoaded] = useState<{ jobId: number; evaluation: SavedEvaluation | null } | null>(null);

  useEffect(() => {
    if (jobId === null) return;
    const controller = new AbortController();
    fetch(`/api/evaluations/${jobId}`, { signal: controller.signal })
      .then(async (res) => (res.ok ? (((await res.json()) as { evaluation?: SavedEvaluation }).evaluation ?? null) : null))
      .catch(() => null)
      .then((evaluation) => {
        if (!controller.signal.aborted) setLoaded({ jobId, evaluation });
      });
    return () => controller.abort();
  }, [jobId]);

  if (jobId === null) return loaded?.evaluation ?? null;
  return loaded?.jobId === jobId ? loaded.evaluation : null;
}

/**
 * A saved evaluation with when it was scored, and "Evaluate again" when the profile changed since.
 * `onEvaluateAgain` runs first (the detail panel closes itself, since on /dashboard the push stays put).
 * `collapsed` starts the long sections closed (the job page).
 */
export function SavedEvaluationView({
  evaluation,
  onEvaluateAgain,
  collapsed = false,
}: {
  evaluation: SavedEvaluation;
  onEvaluateAgain?: () => void;
  collapsed?: boolean;
}) {
  const router = useRouter();
  const { setInitialPrompt } = useChatContext();
  const evaluateAgain = () => {
    onEvaluateAgain?.();
    setInitialPrompt(evaluatePrompt(evaluation.jobId), true);
    router.push("/dashboard");
  };

  const header = (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <h2 className="text-base font-semibold">Your fit</h2>
      <p className="text-xs text-muted-foreground">
        {evaluation.jobFamily} · {evaluation.archetype}
      </p>
      <p className="text-xs text-muted-foreground">
        {/* Server and browser clocks can differ by a minute. */}
        Scored: <span suppressHydrationWarning>{timeAgo(evaluation.updatedAt)}</span>
        {evaluation.stale && (
          <>
            {" "}
            · Scored before your profile changed{" "}
            <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={evaluateAgain}>
              Evaluate again
            </Button>
          </>
        )}
      </p>
    </div>
  );

  return (
    <section aria-label="Your saved evaluation">
      <EvaluationCard data={evaluation} header={header} collapsed={collapsed} className="max-w-none" />
    </section>
  );
}

/** The job page's section: the saved evaluation the page loaded, else nothing. */
export function SavedEvaluationSection({ evaluation }: { evaluation: SavedEvaluation | null }) {
  if (!evaluation) return null;
  return (
    <div id="evaluation">
      <SavedEvaluationView evaluation={evaluation} collapsed />
    </div>
  );
}
