"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Button } from "@ever-hust/ui/button";
import { useChatContext } from "@/components/chat/chat-context";
import { evaluatePrompt } from "@/lib/evaluate-prompt";
import { timeAgo } from "@/lib/format-date";
import type { EvaluationView } from "./evaluation-card";

const EvaluationCard = dynamic(() => import("./evaluation-card").then((mod) => mod.EvaluationCard), {
  ssr: false,
});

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
 */
export function SavedEvaluationView({
  evaluation,
  onEvaluateAgain,
}: {
  evaluation: SavedEvaluation;
  onEvaluateAgain?: () => void;
}) {
  const router = useRouter();
  const { setInitialPrompt } = useChatContext();
  const evaluateAgain = () => {
    onEvaluateAgain?.();
    setInitialPrompt(evaluatePrompt(evaluation.jobId), true);
    router.push("/dashboard");
  };

  return (
    <section aria-label="Your saved evaluation" className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Scored: {timeAgo(evaluation.updatedAt)}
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
      <EvaluationCard data={evaluation} />
    </section>
  );
}

/** The job page's section: the saved evaluation when the user has one, else nothing. */
export function SavedEvaluationSection({ jobId }: { jobId: number }) {
  const evaluation = useSavedEvaluation(jobId);
  if (!evaluation) return null;
  return (
    <div id="evaluation" className="mb-6">
      <h2 className="mb-2 text-lg font-semibold">Your fit evaluation</h2>
      <SavedEvaluationView evaluation={evaluation} />
    </div>
  );
}
