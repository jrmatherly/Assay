"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { runAutoEvaluate, type ScoredRow } from "../lib/auto-evaluate";

/**
 * Starts Best for me automatic evaluation once each time `active` turns true, and returns the
 * note to show while it runs. The logic and its tests live in `lib/auto-evaluate.ts`.
 * `onProgress` reloads the first page and resolves its rows, or null when it could not apply.
 */
export function useAutoEvaluate({
  active,
  isScored,
  onProgress,
}: {
  active: boolean;
  isScored: (jobIds: number[], rows: ScoredRow[]) => boolean;
  onProgress: (signal: AbortSignal) => Promise<ScoredRow[] | null>;
}): { note: string | null } {
  const [note, setNote] = useState<string | null>(null);
  // Latest callbacks without restarting the run when the page re-renders.
  const reload = useEffectEvent(onProgress);
  const checkScored = useEffectEvent(isScored);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void runAutoEvaluate({
      post: async () => {
        const res = await fetch("/api/user/recommended-jobs/evaluate", { method: "POST", signal: controller.signal });
        return { status: res.status, body: await res.json() };
      },
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      onProgress: () => reload(controller.signal),
      isScored: (ids, rows) => checkScored(ids, rows),
      onNote: setNote,
      signal: controller.signal,
    });
    return () => {
      controller.abort();
      setNote(null);
    };
    // Effect events are not dependencies; eslint-plugin-react-hooks 5 predates useEffectEvent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return { note };
}
