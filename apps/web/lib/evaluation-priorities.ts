/**
 * Profile → What matters most. A user's evaluation weights may be partial and fractional
 * (learnPreference stores what they named); resolveWeights fills the rest from the defaults and
 * renormalizes to 100, so a weight's share of the total is what the evaluation scores with.
 */

export type Dimension = { key: string; label: string; weight: number };
/** Dimension key → the weight as typed. */
export type WeightsDraft = Record<string, string>;

export function toWeightsDraft(dimensions: Dimension[], stored: Record<string, number> | undefined): WeightsDraft {
  return Object.fromEntries(
    dimensions.map((d) => {
      const saved = stored?.[d.key];
      return [d.key, String(typeof saved === "number" ? saved : d.weight)];
    }),
  );
}

const parse = (s: string): number | null => {
  const t = s.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return n <= 100 ? n : null;
};

export function priorityRows(dimensions: Dimension[], draft: WeightsDraft) {
  const total = dimensions.reduce((sum, d) => sum + (parse(draft[d.key] ?? "") ?? 0), 0);
  return dimensions.map((d) => {
    const n = parse(draft[d.key] ?? "") ?? 0;
    return { key: d.key, label: d.label, weight: draft[d.key] ?? "", share: total > 0 ? Math.round((n / total) * 100) : 0 };
  });
}

/** The message to show, or null when the weights can be saved. */
export function validateWeights(draft: WeightsDraft): string | null {
  const values = Object.values(draft).map(parse);
  if (values.some((v) => v === null)) return "Each weight must be a number from 0 to 100.";
  if (!values.some((v) => (v ?? 0) > 0)) return "At least one weight must be above 0.";
  return null;
}

export function weightsFromDraft(draft: WeightsDraft): Record<string, number> {
  return Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, parse(v) ?? 0]));
}

/** True when a weight differs from the loaded ones by value, so an untouched Save sends nothing. */
export function weightsChanged(loaded: WeightsDraft, draft: WeightsDraft): boolean {
  return Object.keys(draft).some((k) => parse(draft[k] ?? "") !== parse(loaded[k] ?? ""));
}
