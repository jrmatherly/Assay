export const POLL_MS = 15_000;
export const MAX_POLLS = 12;

export type ScoredRow = { id: number; fitBand: string | null };

type Answer = { status: number; body: { started?: boolean; jobIds?: number[]; reason?: string } };

/**
 * Best for me automatic evaluation from the Jobs page: one POST, then `onProgress` (reload the
 * first page) every POLL_MS until the reload's rows show the started jobs scored or MAX_POLLS have
 * run. A job whose evaluation failed never gets one, so that run uses every poll. `onProgress`
 * resolves null when the reload could not apply because the user loaded more pages, and the run
 * ends; a failed reload ends it too, with no message.
 */
export async function runAutoEvaluate(deps: {
  post: () => Promise<Answer>;
  sleep: (ms: number) => Promise<void>;
  onProgress: () => Promise<ScoredRow[] | null>;
  isScored: (jobIds: number[], rows: ScoredRow[]) => boolean;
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
    let rows: ScoredRow[] | null;
    try {
      rows = await deps.onProgress();
    } catch {
      break;
    }
    if (deps.signal.aborted || rows === null || deps.isScored(jobIds, rows)) break;
  }
  if (!deps.signal.aborted) deps.onNote(null);
}
