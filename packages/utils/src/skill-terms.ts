/**
 * One way to read skills, shared by the sync, the evaluation, the filters and Best for me.
 * Skills compare as lists of lower-case words, so case and separators never matter.
 */

import { COMPOUND_SKILLS, DIRECTED_ALIASES, SKILL_SYNONYM_GROUPS, TEXT_UNSAFE_KEYS } from "./skill-synonyms";

/** A letters-and-digits skill shorter than this (Go, C, R, AI, IT) only matches a listed skill, never free text. */
export const MIN_TEXT_SKILL_LENGTH = 3;

/**
 * Longest word kept as a search term. Postgres refuses a GIN entry over 2,712 bytes and fails the
 * whole statement, so a run of letters that long (a pasted hash, unspaced CJK) is dropped; a pair or
 * skill key is at most twice this.
 */
export const MAX_TERM_LENGTH = 100;

const DESCRIPTION_CHARS = 20_000;
// Combining marks stay inside a word, so scripts like Devanagari or Bengali don't split mid-word.
const WORD_SEPARATOR = /[^\p{L}\p{M}\p{N}+#]+/u;
// `[^<>]`, not `[^>]`: on text full of unclosed `<` the latter backtracks quadratically.
const HTML_TAG = /<[^<>]*>/g;
const HTML_ENTITY = /&[a-z]+;|&#\d+;|&#x[0-9a-f]+;/gi;
// A bracketed level ("Python (Advanced)") qualifies the skill; it is not another name for it.
export const LEVEL_WORDS: ReadonlySet<string> = new Set([
  "basic", "beginner", "intermediate", "advanced", "expert", "fluent", "native", "proficient", "certified",
]);
const LETTERS_AND_DIGITS = /^[\p{L}\p{M}\p{N}]+$/u;

/** Lower-case words in order, repeats kept. Every character but a letter, digit, `+` or `#` separates words. */
export function skillWords(text: string): string[] {
  return text
    .normalize("NFC")
    .toLowerCase()
    .split(WORD_SEPARATOR)
    .filter((w) => w.length > 0);
}

/** The comparison key for a listed skill: `"Node.js"` and `"node-js"` both give `"node js"`. */
export function normalizeSkill(skill: string): string {
  return skillWords(skill).join(" ");
}

const SYNONYMS_OF = new Map<string, readonly string[]>(
  SKILL_SYNONYM_GROUPS.flatMap((group) => group.map((member) => [normalizeSkill(member), group] as const)),
);
// A Map, not the object: a skill named "constructor" must not find Object.prototype's.
const DIRECTED_OF = new Map(Object.entries(DIRECTED_ALIASES));
const COMPOUND_KEYS = COMPOUND_SKILLS.map(normalizeSkill);
const COMPOUND_WORDS = COMPOUND_KEYS.map((key) => key.split(" "));

/** Whether `words[i]` starts one of the `COMPOUND_SKILLS` within these words. */
function headsCompound(words: string[], i: number): boolean {
  return COMPOUND_WORDS.some((compound) => compound.every((w, k) => words[i + k] === w));
}

/**
 * The names a skill goes by: itself, the text outside one balanced `(...)`, the bracketed text when
 * it is a single word, then the other members of each name's synonym group, then its one-way aliases.
 * `"Generative AI (GenAI)"` → itself, `"Generative AI"`, `"GenAI"`; `"Postgres"` → itself, `"PostgreSQL"`.
 */
export function skillAliases(skill: string): string[] {
  const candidates = [skill];
  const open = skill.indexOf("(");
  const close = skill.indexOf(")");
  const balanced =
    open !== -1 && close > open && skill.indexOf("(", open + 1) === -1 && skill.indexOf(")", close + 1) === -1;
  if (balanced) {
    candidates.push(`${skill.slice(0, open)} ${skill.slice(close + 1)}`.trim());
    const inner = skill.slice(open + 1, close).trim();
    if (!/[\s,/]/.test(inner) && !LEVEL_WORDS.has(inner.toLowerCase())) candidates.push(inner);
  }
  const grouped = [...candidates, ...candidates.flatMap((c) => SYNONYMS_OF.get(normalizeSkill(c)) ?? [])];
  const named = [...grouped, ...grouped.flatMap((a) => DIRECTED_OF.get(normalizeSkill(a)) ?? [])];
  const seen = new Set<string>();
  return named.filter((alias) => {
    const key = normalizeSkill(alias);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function adjacentPairs(words: string[]): string[] {
  return words.slice(1).map((w, i) => `${words[i]} ${w}`);
}

/**
 * What a text's terms must contain to mention this alias: its word when it is one word, else its adjacent
 * word pairs, so `"Vendor Risk Management"` needs the phrase, not three scattered words. Null when the
 * alias is too short or ambiguous to find in prose, or is a plain word too (`TEXT_UNSAFE_KEYS`: REST).
 */
export function textTermsOf(alias: string): string[] | null {
  return TEXT_UNSAFE_KEYS.has(normalizeSkill(alias)) ? null : wordTermsOf(alias);
}

function wordTermsOf(alias: string): string[] | null {
  const words = skillWords(alias);
  if (words.length === 0) return null;
  if (words.length === 1) {
    const [word] = words as [string];
    return LETTERS_AND_DIGITS.test(word) && word.length < MIN_TEXT_SKILL_LENGTH ? null : [word];
  }
  return [...new Set(adjacentPairs(words))];
}

/**
 * A job's search terms: the distinct words, then the distinct adjacent word pairs, of its title, each
 * listed skill and the first 20,000 characters of its description with HTML removed. Pairs never span
 * two fields. A word that only ever heads a `COMPOUND_SKILLS` phrase is left out, so "React Native"
 * gives `react native` but not `react`; one occurrence of it on its own, in any field, keeps it.
 */
export function jobSearchTerms(job: { title: string; skills?: unknown; description?: string | null }): string[] {
  const skills = Array.isArray(job.skills) ? job.skills.filter((s): s is string => typeof s === "string") : [];
  const description = (job.description ?? "")
    .replace(HTML_TAG, " ")
    .replace(HTML_ENTITY, " ")
    .slice(0, DESCRIPTION_CHARS);
  const fields = [job.title, ...skills, description].map(skillWords);
  const fits = (term: string) => term.length <= MAX_TERM_LENGTH;
  // Pairs come from the unfiltered words, so two words never pair across a dropped one.
  const pairs = fields.flatMap((words) =>
    adjacentPairs(words).filter((p, i) => fits(words[i]!) && fits(words[i + 1]!)),
  );
  const standalone = new Set(fields.flatMap((words) => words.filter((_, i) => !headsCompound(words, i))));
  return [...new Set([...fields.flat().filter((w) => fits(w) && standalone.has(w)), ...pairs])];
}

/** The distinct keys of a job's listed skills. Anything that is not a non-empty text skill is skipped. */
export function jobSkillKeys(skills: unknown): string[] {
  if (!Array.isArray(skills)) return [];
  const keys = skills.filter((s): s is string => typeof s === "string").map(normalizeSkill);
  const fits = (key: string) =>
    key.length > 0 && key.length <= 2 * MAX_TERM_LENGTH && key.split(" ").every((w) => w.length <= MAX_TERM_LENGTH);
  return [...new Set(keys.filter(fits))];
}

/**
 * Whether a job's listed skill covers the user's skill: same key for some alias, or the job skill holds
 * every word of an alias long enough to match text (`"Azure"` in `"Microsoft Azure"`), unless those words
 * are part of a compound that is another skill (`"React"` in `"React Native"`). Never the other way, so
 * `"Vendor Risk Management"` does not match a listed `"Management"`.
 */
export function jobSkillMatches(userSkill: string, jobSkill: string): boolean {
  const jobKey = normalizeSkill(jobSkill);
  if (!jobKey) return false;
  const jobWords = new Set(jobKey.split(" "));
  const paddedJob = ` ${jobKey} `;
  return skillAliases(userSkill).some((alias) => {
    const key = normalizeSkill(alias);
    if (key === jobKey) return true;
    // wordTermsOf, not textTermsOf: a prose-unsafe `.NET` still matches a listed `ASP.NET`.
    if (wordTermsOf(alias) === null || !skillWords(alias).every((w) => jobWords.has(w))) return false;
    return !COMPOUND_KEYS.some((c) => c !== key && ` ${c} `.includes(` ${key} `) && paddedJob.includes(` ${c} `));
  });
}

/** Whether a job's search terms mention the user's skill under some alias that may match text. */
export function textMentionsSkill(terms: ReadonlySet<string>, userSkill: string): boolean {
  return skillAliases(userSkill).some((alias) => {
    const needed = textTermsOf(alias);
    return needed !== null && needed.every((t) => terms.has(t));
  });
}
