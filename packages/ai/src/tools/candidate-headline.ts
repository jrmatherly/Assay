const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/**
 * The headline the evaluation and Best for me read: the Profile's (`users.headline`), which the user
 * wrote and can edit, else the one the CV parser extracted (`cvParsedData.headline`).
 */
export function candidateHeadline(profileHeadline: unknown, cv: unknown): string | null {
  const cvHeadline = cv && typeof cv === "object" ? (cv as Record<string, unknown>).headline : null;
  return text(profileHeadline) ?? text(cvHeadline);
}
