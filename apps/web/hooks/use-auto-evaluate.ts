"use client";

import { useEffect, useRef, useState } from "react";
import { runAutoEvaluate } from "../lib/auto-evaluate";

/**
 * Starts Best for me automatic evaluation once each time `active` turns true, and returns the
 * note to show while it runs. The logic and its tests live in `lib/auto-evaluate.ts`.
 */
export function useAutoEvaluate({
  active,
  isScored,
  onProgress,
}: {
  active: boolean;
  isScored: (jobIds: number[]) => boolean;
  onProgress: () => void;
}): { note: string | null } {
  const [note, setNote] = useState<string | null>(null);
  // Latest callbacks without restarting the run when the page re-renders.
  const callbacks = useRef({ isScored, onProgress });
  callbacks.current = { isScored, onProgress };

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void runAutoEvaluate({
      post: async () => {
        const res = await fetch("/api/user/recommended-jobs/evaluate", { method: "POST", signal: controller.signal });
        return { status: res.status, body: await res.json() };
      },
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      onProgress: () => callbacks.current.onProgress(),
      isScored: (ids) => callbacks.current.isScored(ids),
      onNote: setNote,
      signal: controller.signal,
    });
    return () => {
      controller.abort();
      setNote(null);
    };
  }, [active]);

  return { note };
}
