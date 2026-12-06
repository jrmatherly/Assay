import type { DealBreakerHit } from "../structured/schemas/evaluation";

const MIN_EVIDENCE = 8;
const MAX_EVIDENCE = 300;
const MAX_BREAKER = 200;
const MAX_HITS = 10;

/** Folds case, whitespace, Unicode forms and typographic quotes and dashes. */
function normalize(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Keeps the model's deal-breaker hits the job text proves: the breaker is one the user saved
 * (stored in the user's spelling) and the quote, at least eight characters, appears in `jobText`.
 * Both sides fold case, whitespace and typography (`normalize`). One hit per breaker, at most ten,
 * and none the stored block's length caps would refuse.
 *
 * `jobText` is the job's own text only. A prompt line the server derived (the untrusted tag, the
 * Remote flag, which defaults to false when a source says nothing) must not back a hit.
 */
export function verifyDealBreakerHits(
  hits: DealBreakerHit[],
  savedBreakers: string[],
  jobText: string,
): DealBreakerHit[] {
  const saved = new Map(savedBreakers.map((b) => [normalize(b), b]));
  const text = normalize(jobText);
  const kept = new Map<string, DealBreakerHit>();
  for (const hit of hits) {
    const key = normalize(hit.breaker);
    const breaker = saved.get(key);
    const evidence = normalize(hit.evidence);
    if (
      !breaker ||
      kept.has(key) ||
      breaker.length > MAX_BREAKER ||
      hit.evidence.length > MAX_EVIDENCE ||
      evidence.length < MIN_EVIDENCE ||
      !text.includes(evidence)
    )
      continue;
    kept.set(key, { breaker, evidence: hit.evidence });
    if (kept.size === MAX_HITS) break;
  }
  return [...kept.values()];
}
