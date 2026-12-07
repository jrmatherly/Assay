import { createHash } from "node:crypto";
import { users } from "@ever-hust/db";

/** The `users.preferences` keys `runEvaluateJob` reads, besides `targetRoles` (below). Keep in step with it. */
const EVALUATION_PREFERENCE_KEYS = [
  "targetSkills",
  "salaryMin",
  "salaryMax",
  "remotePreference",
  "roleLevel",
  "industries",
  "evaluationWeights",
  "dealBreakers",
] as const;

/** The `users` columns an evaluation reads, selected by `runEvaluateJob` and recommended-jobs alike. */
export const evaluationInputColumns = {
  skills: users.skills,
  cvParsedData: users.cvParsedData,
  preferences: users.preferences,
};

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
  );
}

/**
 * sha256 hex of the user inputs an evaluation reads: `users.skills`, `users.cvParsedData` and the
 * preference keys above. A stored fingerprint that differs from the current one means the profile
 * changed since the job was evaluated. The per-call weight override is not an input of the user's.
 */
export function evaluationInputFingerprint(input: {
  skills: unknown;
  cvParsedData: unknown;
  preferences: unknown;
}): string {
  const prefs = (input.preferences ?? {}) as Record<string, unknown>;
  const picked = Object.fromEntries(
    // targetSkills keeps the slot of preferences.skills, which moved into it: a moved value is not a change.
    EVALUATION_PREFERENCE_KEYS.map((k) => [k === "targetSkills" ? "skills" : k, prefs[k] ?? null]),
  );
  // Only when set, so adding the key left every user without target roles their fingerprint.
  if (prefs.targetRoles != null) picked.targetRoles = prefs.targetRoles;
  const json = JSON.stringify(
    canonical({ skills: input.skills ?? null, cvParsedData: input.cvParsedData ?? null, preferences: picked }),
  );
  return createHash("sha256").update(json).digest("hex");
}
