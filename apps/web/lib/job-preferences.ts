import type { UserPreferences } from "./api-schemas";

/**
 * The Profile page's job preferences editor. The form edits a Draft (text for numbers, "" for an
 * unset choice); a save sends only the keys that changed, with null for a cleared one, which
 * PATCH /api/user/settings deletes.
 */

export type Choice = { value: string; label: string };

export const JOB_TYPE_CHOICES: Choice[] = [
  { value: "fulltime", label: "Full-time" },
  { value: "parttime", label: "Part-time" },
  { value: "contract", label: "Contract" },
  { value: "internship", label: "Internship" },
];
export const ROLE_LEVEL_CHOICES: Choice[] = [
  { value: "junior", label: "Junior" },
  { value: "mid", label: "Mid" },
  { value: "senior", label: "Senior" },
  { value: "lead", label: "Lead" },
  { value: "manager", label: "Manager" },
  { value: "executive", label: "Executive" },
];
export const COMPANY_SIZE_CHOICES: Choice[] = [
  { value: "startup", label: "Startup" },
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
  { value: "enterprise", label: "Enterprise" },
];
export const REMOTE_CHOICES: Choice[] = [
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid" },
  { value: "onsite", label: "On-site" },
  { value: "any", label: "Any" },
];
export const TIMELINE_CHOICES: Choice[] = [
  { value: "immediately", label: "Immediately" },
  { value: "1-2-weeks", label: "Within 1–2 weeks" },
  { value: "1-month", label: "Within a month" },
  { value: "just-exploring", label: "Just exploring" },
];

/** The free-text lists, with the limits userPreferencesSchema enforces. */
export const LIST_LIMITS = {
  targetRoles: { max: 10, length: 200 },
  locations: { max: 20, length: 200 },
  industries: { max: 20, length: 200 },
  targetSkills: { max: 100, length: 100 },
  dealBreakers: { max: 10, length: 200 },
} as const;

const MAX_SALARY = 10_000_000;

export type Draft = {
  jobTypes: string[];
  roleLevel: string[];
  companySizes: string[];
  remotePreference: string;
  timeline: string;
  salaryMin: string;
  salaryMax: string;
  salaryCurrency: string;
  locations: string[];
  industries: string[];
  targetSkills: string[];
  dealBreakers: string[];
  targetRoles: string[];
};

type DraftKey = keyof Draft;
const LIST_KEYS = ["jobTypes", "roleLevel", "companySizes", "locations", "industries", "targetSkills", "dealBreakers", "targetRoles"] as const;
const TEXT_KEYS = ["remotePreference", "timeline"] as const;
const SALARY_KEYS = ["salaryMin", "salaryMax"] as const;

/** Each item once, ignoring case, in its first spelling. */
const unique = (items: string[]): string[] => {
  const seen = new Set<string>();
  return items.filter((i) => {
    const k = i.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/**
 * A list without duplicates (the chat and the PATCH can store one; the editor keys items by value),
 * a text value as a one-item list (the chat once stored roleLevel as text), else empty.
 */
const list = (v: unknown): string[] =>
  unique((Array.isArray(v) ? v : typeof v === "string" && v ? [v] : []).filter((x): x is string => typeof x === "string"));

export function toDraft(prefs: UserPreferences): Draft {
  const p = prefs as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const num = (v: unknown) => (typeof v === "number" ? String(v) : "");
  return {
    jobTypes: list(p.jobTypes),
    roleLevel: list(p.roleLevel),
    companySizes: list(p.companySizes),
    remotePreference: text(p.remotePreference),
    timeline: text(p.timeline),
    salaryMin: num(p.salaryMin),
    salaryMax: num(p.salaryMax),
    salaryCurrency: text(p.salaryCurrency),
    locations: list(p.locations),
    industries: list(p.industries),
    targetSkills: list(p.targetSkills),
    dealBreakers: list(p.dealBreakers),
    targetRoles: list(p.targetRoles),
  };
}

const salary = (s: string): number | null => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : null);

/** The message to show, or null when the draft can be saved. */
export function validateDraft(draft: Draft): string | null {
  for (const key of SALARY_KEYS) {
    const raw = draft[key].trim();
    if (raw === "") continue;
    const n = salary(raw);
    if (n === null || n > MAX_SALARY) return "Salary must be a whole number from 0 to 10,000,000.";
  }
  const min = salary(draft.salaryMin);
  const max = salary(draft.salaryMax);
  if (min !== null && max !== null && min > max) return "Minimum salary is above maximum.";
  return null;
}

/** A draft field as it is stored, or null when empty. */
function stored(draft: Draft, key: DraftKey): unknown {
  if ((LIST_KEYS as readonly string[]).includes(key)) {
    const v = draft[key] as string[];
    return v.length > 0 ? v : null;
  }
  if ((SALARY_KEYS as readonly string[]).includes(key)) return salary(draft[key] as string);
  if (key === "salaryCurrency") return draft.salaryCurrency.trim().toUpperCase() || null;
  if ((TEXT_KEYS as readonly string[]).includes(key)) return (draft[key] as string) || null;
  return null;
}

/** The PATCH preferences: each changed key with its new value, or null when it was cleared. */
export function buildPreferencesPatch(saved: UserPreferences, draft: Draft): Record<string, unknown> {
  const before = toDraft(saved);
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(draft) as DraftKey[]) {
    const prev = stored(before, key);
    const next = stored(draft, key);
    if (JSON.stringify(prev) !== JSON.stringify(next)) patch[key] = next;
  }
  return patch;
}

/** The saved preferences after a successful PATCH: sent values set, nulled ones deleted. */
export function applyPreferencesPatch(saved: UserPreferences, patch: Record<string, unknown>): UserPreferences {
  const next: Record<string, unknown> = { ...saved };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next as UserPreferences;
}

/** The fixed choices, then any stored value outside them, so it shows and can be unchecked. */
export function choiceOptions(choices: Choice[], current: string[]): Choice[] {
  const known = new Set(choices.map((c) => c.value));
  return [...choices, ...unique(current.filter((v) => !known.has(v))).map((v) => ({ value: v, label: v }))];
}

/** A stored value's label, or the value as written when it is outside the choices. */
export function labelOf(choices: Choice[], value: string): string {
  return choices.find((c) => c.value === value)?.label ?? value;
}

export type ListKey = keyof typeof LIST_LIMITS;

/** The draft with text typed in a list field but not yet added, so Save does not drop it. */
export function commitPending(draft: Draft, pending: Partial<Record<ListKey, string>>): Draft {
  const next = { ...draft };
  for (const [key, raw] of Object.entries(pending) as [ListKey, string][]) {
    const value = raw.trim().slice(0, LIST_LIMITS[key].length);
    const items = next[key];
    if (!value || items.length >= LIST_LIMITS[key].max) continue;
    if (items.some((i) => i.toLowerCase() === value.toLowerCase())) continue;
    next[key] = [...items, value];
  }
  return next;
}

export type SavePlan =
  | { kind: "invalid"; draft: Draft; message: string }
  | { kind: "unchanged"; draft: Draft }
  | { kind: "save"; draft: Draft; patch: Record<string, unknown> };

/** What Save does with the draft; `draft` is the draft with pending list text added. */
export function planSave(saved: UserPreferences, draft: Draft, pending: Partial<Record<ListKey, string>>): SavePlan {
  const committed = commitPending(draft, pending);
  const message = validateDraft(committed);
  if (message) return { kind: "invalid", draft: committed, message };
  const patch = buildPreferencesPatch(saved, committed);
  if (Object.keys(patch).length === 0) return { kind: "unchanged", draft: committed };
  return { kind: "save", draft: committed, patch };
}
