"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Card } from "@ever-hust/ui/card";
import { toast } from "sonner";

interface BestForMeCardProps {
  initialEnabled: boolean;
  paymentsEnabled?: boolean;
}

/** Settings → automatic evaluation of the top unscored Best for me jobs. Off by default. */
export function BestForMeCard({ initialEnabled, paymentsEnabled = false }: BestForMeCardProps) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async (next: boolean) => {
      const res = await fetch("/api/user/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: { autoEvaluateBestForMe: next } }),
      });
      if (!res.ok) throw new Error("Failed to update Best for me");
      return next;
    },
    onMutate: (next: boolean) => {
      const previous = enabled;
      setEnabled(next);
      return { previous };
    },
    onSuccess: () => {
      // The Jobs page reads the setting from the Best for me list and the profile query.
      queryClient.invalidateQueries({ queryKey: ["user-profile"] });
    },
    onError: (_err, _next, context) => {
      if (context) setEnabled(context.previous);
      toast.error("Failed to update Best for me");
    },
  });

  return (
    <Card id="best-for-me" className="p-6">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <Sparkles className="h-5 w-5" aria-hidden="true" />
        Best for me
      </h2>
      <label className="mt-4 flex cursor-pointer items-start justify-between gap-4">
        <span>
          <span className="block text-sm font-medium">Score my top jobs automatically</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            When on, opening Best for me evaluates up to 5 of your best-matching unscored jobs in the
            background, at most 20 a day. Each evaluation is an AI call; without Pro each one also
            counts toward your 10 evaluations a day.
            {paymentsEnabled && " Each evaluation uses credits."}
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label="Score my top jobs automatically"
          className="mt-1 h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-muted transition-colors before:block before:h-4 before:w-4 before:translate-x-0.5 before:translate-y-0.5 before:rounded-full before:bg-background before:shadow before:transition-transform checked:bg-primary checked:before:translate-x-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          checked={enabled}
          disabled={mutation.isPending}
          onChange={(e) => mutation.mutate(e.target.checked)}
        />
      </label>
    </Card>
  );
}
