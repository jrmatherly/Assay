// Kept apart from evaluation-card.tsx, which the dashboard loads lazily: a job card imports
// only these, not the whole card.
export type EvaluationBand =
  | "apply_now"
  | "worth_it"
  | "specific_reason"
  | "not_recommended";

export const BAND_META: Record<
  EvaluationBand,
  { label: string; pill: string }
> = {
  apply_now: {
    label: "Apply now",
    pill: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
  },
  worth_it: {
    label: "Worth it",
    pill: "bg-green-500/15 text-green-600 dark:text-green-400 border-green-500/30",
  },
  specific_reason: {
    label: "For a specific reason",
    pill: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30",
  },
  not_recommended: {
    label: "Skip — here's why",
    pill: "bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30",
  },
};
