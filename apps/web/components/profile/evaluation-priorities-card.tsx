"use client";

import { useId, useState } from "react";
import { Scale } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@ever-hust/ui/button";
import { Card } from "@ever-hust/ui/card";
import { Input } from "@ever-hust/ui/input";
import { DIMENSION_SOURCE_LABEL, EVALUATION_DIMENSIONS } from "@ever-hust/utils";
import {
  priorityRows,
  toWeightsDraft,
  validateWeights,
  weightsChanged,
  weightsFromDraft,
} from "@/lib/evaluation-priorities";
import { errorToast, throwIfRefused } from "@/lib/save-error";

const dimensions = [...EVALUATION_DIMENSIONS];

/** Profile → how much each evaluation dimension counts in a job's fit score. */
export function EvaluationPrioritiesCard({ initial }: { initial?: Record<string, number> }) {
  const [loaded, setLoaded] = useState(() => toWeightsDraft(dimensions, initial));
  const [draft, setDraft] = useState(loaded);
  const [error, setError] = useState<string | null>(null);
  const [custom, setCustom] = useState(Boolean(initial));
  const headingId = useId();

  const mutation = useMutation({
    mutationFn: async (weights: Record<string, number> | null) => {
      const res = await fetch("/api/user/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: { evaluationWeights: weights } }),
      });
      await throwIfRefused(res);
      return weights;
    },
    onSuccess: (weights) => {
      const next = toWeightsDraft(dimensions, weights ?? undefined);
      setLoaded(next);
      setDraft(next);
      setCustom(weights !== null);
      toast.success(weights ? "Priorities saved" : "Priorities reset to defaults");
    },
    onError: (err) => {
      const message = errorToast(err);
      if (message) toast.error(message);
    },
  });

  const save = () => {
    const problem = validateWeights(draft);
    setError(problem);
    if (!problem) mutation.mutate(weightsFromDraft(draft));
  };

  return (
    <Card className="p-6" role="region" aria-labelledby={headingId}>
      <h2 id={headingId} className="flex items-center gap-2 text-lg font-semibold">
        <Scale className="h-5 w-5" aria-hidden="true" />
        What matters most
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        How much each factor counts in a job&apos;s fit score. Each weight&apos;s share of the total is what
        counts. The assistant also adjusts these when you tell it what matters to you. After a change,
        jobs you already scored show as scored before your profile changed.
      </p>
      <form
        className="mt-4 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {priorityRows(dimensions, draft).map((row, i) => (
            <div key={row.key} className="flex items-center gap-3">
              <div className="flex-1">
                <label htmlFor={`${headingId}-${row.key}`} className="text-sm">
                  {row.label}
                </label>
                <span className="ml-1.5 text-[10px] uppercase text-muted-foreground">
                  {DIMENSION_SOURCE_LABEL[dimensions[i]!.source]}
                </span>
                <p id={`${headingId}-${row.key}-desc`} className="text-xs text-muted-foreground">
                  {dimensions[i]!.description}
                </p>
              </div>
              <Input
                id={`${headingId}-${row.key}`}
                aria-describedby={`${headingId}-${row.key}-desc`}
                className="h-8 w-20"
                inputMode="decimal"
                value={row.weight}
                onChange={(e) => setDraft((d) => ({ ...d, [row.key]: e.target.value }))}
              />
              <span className="w-10 text-right text-sm tabular-nums text-muted-foreground">{row.share}%</span>
            </div>
          ))}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          {/* An untouched Save would store the defaults as the user's own and mark every score stale. */}
          <Button type="submit" size="sm" disabled={mutation.isPending || !weightsChanged(loaded, draft)}>
            Save
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={mutation.isPending || !custom}
            onClick={() => mutation.mutate(null)}
          >
            Reset to defaults
          </Button>
        </div>
      </form>
    </Card>
  );
}
