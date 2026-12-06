export const POLL_MS = 15_000;
export const MAX_POLLS = 12;

type Answer = { status: number; body: { started?: boolean; jobIds?: number[]; reason?: string } };

/**
 * Best for me automatic evaluation from the Jobs page: one POST, then `onProgress` (reload the
 * list) every POLL_MS until the started jobs carry a score or MAX_POLLS have run. A job whose
 * evaluation failed never gets one, so that run uses every poll.
 */
export async function runAutoEvaluate(deps: {
  post: () => Promise<Answer>;
  sleep: (ms: number) => Promise<void>;
  onProgress: () => Promise<void> | void;
  isScored: (jobIds: number[]) => boolean;
  onNote: (note: string | null) => void;
  signal: AbortSignal;
}): Promise<void> {
  let answer: Answer;
  try {
    answer = await deps.post();
  } catch {
    return;
  }
  if (deps.signal.aborted) return;
  const { started, jobIds = [], reason } = answer.body;
  if (reason === "limit") return deps.onNote("Daily evaluation limit reached.");
  // in_flight: an earlier open started this run; follow it.
  if (!(started || reason === "in_flight") || jobIds.length === 0) return;

  deps.onNote(`Scoring your top ${jobIds.length} jobs…`);
  for (let poll = 0; poll < MAX_POLLS; poll++) {
    await deps.sleep(POLL_MS);
    if (deps.signal.aborted) return;
    await deps.onProgress();
    if (deps.signal.aborted || deps.isScored(jobIds)) break;
  }
  if (!deps.signal.aborted) deps.onNote(null);
}
