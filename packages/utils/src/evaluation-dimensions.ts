/**
 * The ten factors a job's fit score is weighed on. The evaluation engine, its prompt, the chat's
 * learnPreference tool, the Profile priorities card and the evaluation card all read this list.
 * Keys and default weights are stored data (evaluations, preferences.evaluationWeights): never
 * change them. Labels and descriptions are user-facing and may be reworded.
 */

export const DIMENSION_KEYS = [
  "north_star",
  "cv_match",
  "level",
  "comp",
  "growth",
  "remote",
  "reputation",
  "tech",
  "speed",
  "culture",
] as const;

export type DimensionKey = (typeof DIMENSION_KEYS)[number];

export interface EvaluationDimension {
  key: DimensionKey;
  label: string;
  description: string;
  /** The model-facing definition, for the factors the model scores. */
  prompt?: string;
  /** Percentage; the defaults sum to 100. */
  weight: number;
  source: "llm" | "deterministic";
}

export const EVALUATION_DIMENSIONS: readonly EvaluationDimension[] = [
  {
    key: "north_star",
    label: "Fit with your target roles",
    description: "How closely the job matches the roles you're aiming for. Uses your headline until you add target roles.",
    prompt: "alignment to the candidate's target roles (or, with none, their headline).",
    weight: 25,
    source: "llm",
  },
  {
    key: "cv_match",
    label: "Skills and experience",
    description: "How well your CV and skills meet what the posting asks for.",
    prompt: "how well the CV evidence meets the JD (anchor on the overlap baseline above when there is one; otherwise judge from the description).",
    weight: 15,
    source: "llm",
  },
  {
    key: "level",
    label: "Seniority",
    description: "The job's level against yours. Neutral when the posting doesn't say, as about 3 in 10 don't.",
    weight: 15,
    source: "deterministic",
  },
  {
    key: "comp",
    label: "Pay",
    description: "The posted pay against your salary target. Neutral when no pay is posted, as in more than half of postings.",
    weight: 10,
    source: "deterministic",
  },
  {
    key: "growth",
    label: "Growth",
    description: "The AI's read of the room to grow toward your next level.",
    prompt: "trajectory / path to the next level.",
    weight: 10,
    source: "llm",
  },
  {
    key: "remote",
    label: "Remote or on-site",
    description:
      "Remote, hybrid or on-site against your preference. Neutral when the posting doesn't say, as about 6 in 10 don't. It doesn't check the city.",
    weight: 5,
    source: "deterministic",
  },
  {
    key: "reputation",
    label: "Employer reputation",
    description: "The AI's read of the employer's standing and any red flags.",
    prompt: "employer reputation / absence of red flags.",
    weight: 5,
    source: "llm",
  },
  {
    key: "tech",
    label: "Tech stack",
    description: "How modern and relevant the tools are to you.",
    prompt: "stack modernity / relevance to the candidate.",
    weight: 5,
    source: "llm",
  },
  {
    key: "speed",
    label: "Hiring speed",
    description: "The AI's rough estimate of how quickly the process reaches an offer.",
    prompt: "likely time-to-offer.",
    weight: 5,
    source: "llm",
  },
  {
    key: "culture",
    label: "Work culture",
    description: "Signs of a hands-on, builder culture versus bureaucracy.",
    prompt: "builder vs bureaucratic signals.",
    weight: 5,
    source: "llm",
  },
];

/** Who scores a factor, as the cards tag it. */
export const DIMENSION_SOURCE_LABEL = { llm: "AI", deterministic: "Rules" } as const;

export function findDimension(key: string): EvaluationDimension | undefined {
  return EVALUATION_DIMENSIONS.find((d) => d.key === key);
}

/** A factor's plain name; a key the registry doesn't know (an old evaluation's) is title-cased. */
export function dimensionLabel(key: string): string {
  return (
    findDimension(key)?.label ??
    key
      .split(/[\s_-]+/)
      .map((w) => (w.length > 0 ? w[0]!.toUpperCase() + w.slice(1) : w))
      .join(" ")
  );
}
