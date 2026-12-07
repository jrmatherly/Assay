# Skill Matching Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Finished. Released in v0.3.9 (tag on `88e27af`, 2026-12-07), after two whole-branch reviews (Fable 5.2 high, Opus 5.5 high) whose Important findings are fixed. Moved to completed on the owner's call before the production check came back: the deploy, the fill and the read-only production check (Task 6's last box) are with the home-cluster session, and their results go in that box when they arrive. Reviewed 2026-12-07 (Fable 5.2, high) and revised: side table, ordered keys, no SQL normalisation, phrase pairs, the query shape. Written 2026-12-07 from read-only production data and a local prototype (both below); the two open decisions were settled from a second production study the same day (Decisions, at the end). Every commit, push and tag needs the owner's yes.

**Goal:** Match a user's skills to jobs the way a person reads a posting. Stop telling the evaluation a job is a 0% skills match when the job lists no skills. Treat `Python`/`python`, `Node.js`/`node-js` and `Generative AI (GenAI)`/`GenAI` as the same skill. Let Best for me find skills in a job's title and description, not only in the 9% of jobs that list skills.

**Architecture:** One tokenizer in `@ever-hust/utils` turns text into lower-case words (`skillWords`), and skills compare as word lists, with a skill's bracketed alias counting too. A new side table, `job_search_terms` (one row per job: its distinct words and adjacent word pairs, plus its listed skills normalised), carries two GIN indexes. The sync writes it only for rows the upsert inserted or changed, and a cron route fills and prunes it. The `jobs` row and its last-seen refresh are untouched. The evaluation, the drafting tools, the skills filters and Best for me all match through the same rules.

**Tech Stack:** TypeScript, Drizzle on Postgres 18 (`drizzle-kit push`), Next.js 16 route handlers, Jest, Playwright.

**Spec:** None separate. The research and the prototype below are the requirements; the owner asked for this plan on 2026-12-07.

## Research (read-only production, 2026-12-07 ~19:35 UTC)

Window W is jobs posted (or created) in the last 30 days: 35,718 of 48,323.

| Finding | Number |
| --- | --- |
| Jobs in W with any stored skill | 3,355 (9.4%); all-time 6,021 (12.5%); median 4 skills each |
| Sources that send skills | internshala, jobsbylevel, bdjobs, remoteok, solidjobs (3,327 of the 3,355). mycareersfuture, himalayas, dice, builtin, linkedin, wellfound send none |
| Jobs in W without skills but with a description of 200+ characters | 21,143 of 32,363 (65%) |
| Skill keys stored in more than one spelling | 237 (`Python` 299 / `python` 193; `aws` 92 / `AWS` 14; `typescript` 55 / `TypeScript` 22 / `Typescript` 3) |
| Separator variants | `node-js` / `Node.js`, `ci-cd` / `CI/CD`, `machine-learning` / `Machine Learning` |
| The owner's 84 skills, exact case-insensitive match against W | 56 match no job. Matches only for common tooling (Python 492, SQL 188, Kubernetes 92, TypeScript 80, Docker 59) |
| Loose match, "either name contains the other" | Mostly noise: "Management" matches Privileged Access, Vendor Risk and AI Cost Management; also "api", "azure", "Linux", "CISCO" |
| Useful loose matches | Bracketed aliases (`Generative AI (GenAI)` ↔ `GenAI`, `(MCP)` ↔ `mcp`) and job skills that contain the user's (`Microsoft Azure` ⊇ `Azure`, `MS SQL Server` ⊇ `SQL`) |

Code, all confirmed 2026-12-07:

- `evaluate-job.ts:208` prints `CV skill-overlap baseline: 0% — matched: none; missing: none` whenever the job lists no skills, because `cvSkillOverlap` returns ratio 0 with nothing to compare. The system prompt makes it a fixed fact, and `cv_match` (15% weight) is defined as "anchor on the overlap baseline above" (`evaluation-dimensions.ts:47`). About 90% of evaluations anchor on that false 0%.
- `searchJobs` (`search-jobs.ts:122-130`) and `GET /api/v1/jobs?skills=` (`v1/jobs/route.ts:96-106`) filter with `skills @> '["<skill>"]'`, which is case-sensitive and exact.
- Normalisation differs by place: `cvSkillOverlap` trims and lower-cases; Best for me (`best-for-me.ts:134`) lower-cases only; `generate-cover-letter.ts:84` and `interview-prep.ts:80` compare lower-cased only; `keyword-evidence.ts` has its own rules for CV evidence (left as is: it is conservative on purpose).
- Best for me matches only the first 30 user skills (`match-profile.ts:85-92`); its points stop at 7 matches anyway.
- Trommel has no skill extraction: 26 source plugins pass the board's own tags through.

## Research: what a description mention is worth (read-only production, 2026-12-07 ~19:45 UTC)

Mention = case-insensitive whole-word match in title + the first 20,000 characters of the description (boundary: string edge or a character that isn't a letter, digit, `+` or `#`). Skills under 3 characters skipped.

| Question | Finding |
| --- | --- |
| Does the text recover a job's listed skills? | Yes: of 858 listed skills (1,257 jobs in W with both skills and a description), 773 are mentioned in the text (90%) |
| How often is a mentioned skill also listed? | 22% overall (773 of 3,552). Driven by generic words: Communication 609 mentioned / 6 listed, Excel 201 / 4, Leadership 196 / 12, Marketing 347 / 60. Technical skills about 2 to 1: Python 234 / 155, SQL 200 / 73, Kubernetes 57 / 15 |
| How far do mentions reach? | 5,348 of 22,441 recent jobs with a description mention at least one of the owner's skills; 2,210 mention 3+, 1,050 mention 5+. 50 of his 83 skills appear in 10+ jobs (Python 2,536, SQL 1,727, CI/CD 1,673, Azure 1,469, Kubernetes 1,233), against 56 of 84 that no job lists |
| Is a mention a real requirement? | Sample of 15 jobs with no listed skills, 30 mentions judged by hand: about 21 core requirements or responsibilities, 5 in "X or Y" or "for example" lists, 4 preferred or optional (a "Preferred Qualifications" heading, a freelance "whatever you prefer") |
| How often is a mention hedged? | "nice to have / bonus / plus / preferred / familiarity / exposure / desirable" in the 80 characters before the first mention: Python 5.0%, SQL 5.9%, Azure 7.8%, Kubernetes 6.7%, Terraform 7.0% (a lower bound: a heading further up or "…is a plus" after is missed) |
| Ambiguous words | "Flux" and "RAG" are also ordinary words; both sampled RAG hits were the AI meaning |
| Format | Descriptions are stored with HTML or markdown, so tags and entities would become words (`li`, `div`, `amp`) unless stripped first |
| Precedent in the owner's own tooling | `~/dev/career-ops` grades each posting requirement critical / high / meaningful / preferred / low_signal and reads "Requirements" and "Nice to have" sections separately (`evals/record-claude.mjs:115`, `browser-extract.mjs:867`): a bare mention is weaker than a stated requirement, but still evidence |

External search (December 2026) was unavailable from this session (the search tool cancelled; DuckDuckGo answered with a bot challenge), so these decisions rest on the production data above, not on other job sites' published methods.

## Prototype (local Postgres 18, 48,000 synthetic jobs, ~4,100-character descriptions, 2026-12-07)

| Option | Result | Verdict |
| --- | --- | --- |
| `to_tsvector` per row at query time | 5 min 48 s for 30 skills | Out |
| Stored generated `tsvector`, per-row `@@` for 30 skills | 2.2 s; column add rewrites the table in 14 s | Too slow per query |
| Stored `text[]` of distinct words, per-row `@>` | 2.3 s | Too slow per query |
| Same `text[]`, GIN index, one index lookup per skill, then count per job | 320 ms worst case (every skill word in nearly every job) | Chosen shape |
| A generated column's cost on the sync's last-seen refresh (`UPDATE … SET updated_at`) | 400 KB of WAL against 280 KB without it, for 200 rows (+43%), with short descriptions; more with real ones | Not generated: write the words only when content changes. The plan review then measured a GIN index on `jobs` at about 13× the WAL of a non-HOT refresh, so the words moved to a side table (Global Constraints) |
| `drizzle-kit push` of a `text[]` column + GIN index, on an empty and on a populated table | Applies with no prompt; a second push reports no changes | Fine |

Production runs the migrate job as a Helm `pre-install,pre-upgrade` hook (`home-cluster/kubernetes/apps/assay/assay/app/helmrelease.yaml:133`), so the push finishes before new web pods start.

## Global Constraints

- pnpm only. Tests: `pnpm test --selectProjects <project> --testPathPatterns <pattern>`; integration tests opt-in by their env var with `--runInBand` (`.claude/rules/unit-tests.md`).
- Search words live in `job_search_terms`, never on `jobs`. The `jobs` row, `CONTENT_COLUMNS` and the last-seen refresh do not change. The review measured a 300-word GIN index on `jobs` at about 13 times the WAL of a non-HOT refresh (1,069,399 bytes against 81,640 for 200 rows).
- `job_search_terms` has a plain `id integer primary key` and no foreign key. Cleanup's reference guard (`cleanup.ts:84-105`, columns named like `job_id` or any foreign key to `jobs`) treats it as a derived table, not a reference. The fill route deletes rows whose job is gone, and a job without a row falls back to its stored skills.
- One tokenizer: the sync, the fill route, the SQL parameters, the evaluation and the drafting tools all call `@ever-hust/utils`. SQL never normalises or tokenises text.
- Free-text matching (title, description) skips an alias made only of letters and digits that is shorter than `MIN_TEXT_SKILL_LENGTH` = 3 characters (Go, C, R, AI, IT). An alias containing `+` or `#` (C#, F#, C++) is allowed. All of them still match a job's listed skills.
- `GET /api/v1/jobs?skills=` keeps its meaning (the job lists the skill); it only stops being sensitive to case and separators (`.claude/rules/api-routes.md`: add fields, never change what one means).
- Best for me keeps its point scale: skills 5 points each, at most 7 (35). Mentions count the same as listed skills, except a skill above `MENTION_UBIQUITY_MAX` = 0.2 (Decisions).
- Every INSERT into `jobs` still runs through `withBoundedJobsInsert` (`.claude/rules/jobs-sync.md`). The side-table write is a separate statement after that transaction commits.
- Schema change: run `pnpm db:push` twice against a throwaway Postgres; the second reports no changes (`.claude/rules/database.md`).
- The fill route authenticates with `CRON_SECRET` through `createCronHandler`, is idempotent, and never touches `jobs`.

## Review Focus

1. **A job with no listed skills** never produces a 0% skills baseline in the evaluation prompt; the model is told to judge from the description. Test in Task 2.
2. **Short or ambiguous skills** (Go, C, R, AI, IT) never match description prose ("go to market", "it is") but still match a job that lists them, while `C#` matches its text. Tests in Tasks 1 and 5.
3. **Separator, case and repeated-word variants** match both ways (`Node.js`/`node-js`, `CI/CD`/`ci-cd`, `Python`/`python`, `Site-to-Site VPN`), while `C++` and `C#` stay distinct from `C`. Tests in Task 1, and against Postgres in Task 4.
4. **Jobs without a `job_search_terms` row** (before the fill, or inserted by older code during a rollout) rank and filter by their stored skills and never error. Tests in Tasks 4 and 5.
5. **Generic or scattered words** never make a match by themselves: "Vendor Risk Management" needs the phrase, and does not match "Management" or "product management… vendor… risk". Tests in Tasks 1 and 5.

---

### Task 1: The tokenizer and the skill-matching rules

**Files:**
- Create: `packages/utils/src/skill-terms.ts`; export from `packages/utils/src/index.ts`
- Test: new `packages/utils/src/skill-terms.test.ts`

**Interfaces:**
- Produces:
  - `MIN_TEXT_SKILL_LENGTH = 3`
  - `skillWords(text: string): string[]`: `text.normalize("NFC").toLowerCase()`, split on every run of characters other than Unicode letters, digits, `+` and `#` (`/[^\p{L}\p{N}+#]+/u`), empties dropped. Keeps order and repeats. One-letter words stay (`C`, `R` are skills).
  - `normalizeSkill(skill: string): string` = `skillWords(skill).join(" ")`. The comparison key for listed skills.
  - `skillAliases(skill: string): string[]`: the skill; the text outside round brackets when the skill has one balanced `(...)`; that bracketed text when it is one word (no space, comma or slash). Deduplicated by `normalizeSkill`; an alias whose key is empty is dropped, so two empty keys never compare equal. Other brackets are ordinary characters. `"Generative AI (GenAI)"` → `["Generative AI (GenAI)", "Generative AI", "GenAI"]`; `"Agent Frameworks (Microsoft, Anthropic, OpenAI, open source)"` → `[…, "Agent Frameworks"]`.
  - `textTermsOf(alias: string): string[] | null`: what a text must contain for the alias: its distinct words when it has one word, else its adjacent word pairs (`"vendor risk"`, `"risk management"`). Null when the alias may not match free text (Global Constraints).
  - `jobSearchTerms(job: { title: string; skills?: unknown; description?: string | null }): string[]`: HTML tags (`/<[^>]*>/g`) and entities (`/&[a-z]+;|&#\d+;/gi`) replaced by spaces in the description, then the distinct words and distinct adjacent word pairs of the title, each listed skill (strings only; non-arrays ignored) and the first 20,000 characters of the description, words first, in first-seen order.
  - `jobSkillKeys(skills: unknown): string[]`: distinct non-empty `normalizeSkill` of each listed string skill.
  - `jobSkillMatches(userSkill: string, jobSkill: string): boolean` (argument order matters): true when, for some alias of the user's skill, `normalizeSkill(jobSkill)` equals the alias's key, or the job skill's words contain every word of the alias and `textTermsOf(alias)` is not null. Never the other direction. So `"React"` matches a listed `"React Native"`, which is intended: a React Native role needs React.
  - `textMentionsSkill(terms: ReadonlySet<string>, userSkill: string): boolean`: true when some alias has non-null `textTermsOf` and all of them are in `terms`.

- [x] **Step 1: Failing tests,** one `it` per row:

  | call | expected |
  | --- | --- |
  | `skillWords("Node.js, CI/CD and C++ / C# on .NET")` | `["node", "js", "ci", "cd", "and", "c++", "c#", "on", "net"]` |
  | `skillWords("Zarządzanie projektem")`; `skillWords("re\u0301sume\u0301")` (decomposed) | `["zarządzanie", "projektem"]`; `["résumé"]` |
  | `normalizeSkill("Site-to-Site VPN")` | `"site to site vpn"` (repeats kept) |
  | `jobSkillMatches("Python", "python")`, `("Node.js", "node-js")`, `("CI/CD", "ci-cd")`, `(".NET", ".Net")` | true |
  | `jobSkillMatches("Generative AI (GenAI)", "GenAI")`, `("Model Context Protocol (MCP)", "mcp")` | true |
  | `jobSkillMatches("Azure", "Microsoft Azure")`, `("SQL", "MS SQL Server")`, `("React", "React Native")` | true |
  | `jobSkillMatches("Vendor Risk Management", "Management")`, `("Linux Server Administration", "Linux")` | false |
  | `jobSkillMatches("C", "C++")`, `("C", "C#")`; `jobSkillMatches("C", "c")` | false; true |
  | `jobSkillMatches("Go", "Go")`; `jobSkillMatches("Go", "Go Programming")`; `jobSkillMatches("()", "--")` | true; false; false |
  | `textMentionsSkill(new Set(jobSearchTerms({ title: "", description: "We use GitHub Actions and Kubernetes" })), "GitHub Actions")` | true |
  | `textMentionsSkill(…"Product management with a vendor focus and risk reviews"…, "Vendor Risk Management")` | false (words present, phrase absent) |
  | `textMentionsSkill(…"Go to market with AI"…, "Go")`, `(…, "AI")`; `textMentionsSkill(…"Strong C# skills"…, "C#")` | false, false; true |
  | `jobSearchTerms({ title: "", description: "<li>Kubernetes &amp; <b>Terraform</b></li>" })` | contains `kubernetes`, `terraform`; no `li`, `b`, `amp` |

- [x] **Step 2: Run** `pnpm test --selectProjects utils --testPathPatterns skill-terms`. Expected: FAIL (module missing).
- [x] **Step 3: Implement** the functions and the constant.
- [x] **Step 4: Run** the Step 2 command. Expected: PASS.
- [x] **Step 5: Commit** `feat(skills): one tokenizer and matching rule for skills, with bracketed aliases`.

### Task 2: The evaluation and the drafting tools use the rules

**Files:**
- Modify: `packages/ai/src/evaluation/scoring.ts:321-347` (`cvSkillOverlap` matches a job skill when any user skill `jobSkillMatches(userSkill, jobSkill)`; `normSkill` goes)
- Modify: `packages/ai/src/tools/evaluate-job.ts:208` (the baseline line, below)
- Modify: `packages/utils/src/evaluation-dimensions.ts:47` (`cv_match` prompt: `"how well the CV evidence meets the JD (anchor on the overlap baseline above when there is one; otherwise judge from the description)."`)
- Modify: `packages/ai/src/tools/generate-cover-letter.ts:84-88` (`matchingSkills`: user skills `s` with some job skill `j` where `jobSkillMatches(s, j)`), `packages/ai/src/tools/interview-prep.ts:80-86` (the same for `matchingSkills`; `missingSkills`: job skills `j` with no user skill `s` where `jobSkillMatches(s, j)`)
- Modify: `.claude/rules/ai-chat.md` (Scoring factors: the baseline line and the no-skills case)
- Test: `packages/ai/src/evaluation/scoring.test.ts`, `packages/ai/src/tools/evaluate-job-skills.test.ts`, `packages/utils/src/evaluation-dimensions.test.ts`, `packages/ai/src/tools/interview-prep.test.ts`, and a new `packages/ai/src/tools/generate-cover-letter.test.ts` (mock the db as `interview-prep.test.ts` does)

**Interfaces:**
- Consumes: `jobSkillMatches`, `textMentionsSkill`, `jobSearchTerms` (Task 1).
- `cvSkillOverlap(userSkills, jobSkills)` keeps its signature and `CvOverlap` shape.
- When the job lists skills, the prompt line keeps its form. When it lists none, the line is exactly: `CV skill-overlap baseline: none — the posting lists no skills. Candidate skills the title or description mentions: <up to 20, comma-separated, or "none">. Judge cv_match from the description.` The mentions are the candidate's claimed skills (`allCandidateSkills(users.skills, cv.skills)`, in that order) for which `textMentionsSkill(new Set(jobSearchTerms({ title, description: <the same 3,000-character slice the prompt shows, evaluate-job.ts:126> })), skill)`.

- [x] **Step 1: Failing tests.** `cvSkillOverlap(["Node.js", "Generative AI (GenAI)", "Azure"], ["node-js", "GenAI", "Microsoft Azure", "Go"])` matches the first three and misses `Go`. `evaluate-job-skills.test.ts`: a job with `skills: []` whose description mentions Kubernetes and Terraform gives the no-skills line with `Kubernetes, Terraform`, and never contains `baseline: 0%`; a job with skills keeps the percentage line; the definitions case pins the new `cv_match` line, which `evaluation-dimensions.test.ts` also pins. `interview-prep.test.ts`: a job listing `node-js` puts the user's `Node.js` in matching, not missing.
- [x] **Step 2: Run** `pnpm test --selectProjects ai --selectProjects utils --testPathPatterns "scoring|evaluate-job|evaluation-dimensions|cover-letter|interview-prep"`. Expected: the new cases FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** the Step 2 command, `pnpm check-types`, `pnpm lint`. Expected: PASS.
- [x] **Step 5: Commit** `fix(evaluation): stop anchoring skills on a 0% baseline when a posting lists no skills`.

### Task 3: The `job_search_terms` side table, written by the sync and filled by a route

**Files:**
- Create: `packages/db/src/schema/job-search-terms.ts`, re-exported from `schema/index.ts`: `jobSearchTerms = pgTable("job_search_terms", { id: integer("id").primaryKey(), terms: text("terms").array().notNull(), skillKeys: text("skill_keys").array().notNull() }, (t) => [index("job_search_terms_terms_idx").using("gin", t.terms), index("job_search_terms_skill_keys_idx").using("gin", t.skillKeys)])`. No foreign key (Global Constraints).
- Modify: `packages/triggers/src/ingest/job-store.ts`: `buildUpsertQuery`'s `returning` gains `id: jobs.id`; `WrittenRow` gains `id: number`; `JobStore` gains `writeSearchTerms(ids: number[]): Promise<void>`. It reads `id, title, skills, description` for those ids (one bounded read), computes `jobSearchTerms` and `jobSkillKeys`, and upserts `job_search_terms` on `id` (one statement, `DO UPDATE SET terms = excluded.terms, skill_keys = excluded.skill_keys`). It retries only transient connection errors (`transient-retry.ts`).
- Modify: `packages/triggers/src/ingest/ingestor.ts:586` and `:613` (both `upsertBatch` calls): afterwards, call `store.writeSearchTerms(written.map((w) => w.id))`. Unchanged rows are never written, so they cost nothing.
- Create: `packages/triggers/src/work/fill-search-terms.ts` (`runFillSearchTerms(opts?: { batchSize?: number; budgetMs?: number; database?: Database }): Promise<{ written: number; pruned: number; remaining: number }>`): the same loop shape as `runBackfillWorkMode` over `jobs j WHERE NOT EXISTS (SELECT 1 FROM job_search_terms t WHERE t.id = j.id) ORDER BY j.id`, batches of 1,000 through the same helper as `writeSearchTerms`, then `DELETE FROM job_search_terms t WHERE NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id = t.id)`. Export from `work/index.ts`.
- Create: `apps/web/app/api/cron/fill-search-terms/route.ts` (`createCronHandler("fill-search-terms", () => runFillSearchTerms())`, `runtime = "nodejs"`, `maxDuration = 300`)
- Modify: `packages/triggers/src/work/cleanup.ts` (a comment beside `JOB_REFERENCING_COLUMNS`: `job_search_terms` is derived and pruned by the fill route, so it holds no foreign key and is not a reference)
- Modify: `.github/workflows/ci.yml` (the job-store step's pattern gains `fill-search-terms.integration`), `docs/internal/CRON_ENDPOINTS.md`, `.claude/rules/jobs-sync.md` (one line on the side table and why it is off `jobs`), `docs/upstream-review/deviations.md` (one row)
- Test: `packages/triggers/src/ingest/job-store.test.ts` (the returning clause), `packages/triggers/src/ingest/job-store.integration.test.ts`, new `packages/triggers/src/work/fill-search-terms.integration.test.ts`, `packages/triggers/src/work/cleanup.test.ts`, `apps/web/lib/__tests__/cron-routes.test.ts`

**Interfaces:**
- Consumes: `jobSearchTerms`, `jobSkillKeys` (Task 1).
- Produces: the `jobSearchTerms` table (`id`, `terms`, `skillKeys`) and `runFillSearchTerms`.

- [x] **Step 1: Failing tests.**
  - The job-store integration test: a synced job gets a `job_search_terms` row; re-syncing it unchanged reports `unchanged: 1` and leaves the side row's xmin as it was; changing its description rewrites both. The existing WAL test passes unchanged.
  - The fill integration test: it fills every job without a row, writes the same arrays `writeSearchTerms` would (compare with a synced row), and prunes a side row whose job is deleted. A second run reports `written: 0, pruned: 0`, and a run with `batchSize: 1` and `budgetMs: 0` reports `remaining > 0`.
  - `cleanup.test.ts`: the reference guard passes with the table in the schema.
  - `cron-routes.test.ts`: the new route row.
- [x] **Step 2: Run** `pnpm test --selectProjects triggers --selectProjects web-lib --testPathPatterns "job-store.test|cleanup|cron-routes"`, then `JOBS_SYNC_IT_DATABASE_URL=… pnpm test --selectProjects triggers --runInBand --testPathPatterns "job-store.integration|fill-search-terms.integration"`. Expected: FAIL.
- [x] **Step 3: Implement,** then `pnpm db:push` twice on a throwaway database (the second reports no changes).
- [x] **Step 4: Run** the Step 2 commands, `pnpm check-types`, `pnpm lint`. Expected: PASS.
- [x] **Step 5: Commit** `feat(jobs): keep each job's search words in a side table the sync writes only when content changes`.

### Task 4: Skills filters

**Files:**
- Create: `packages/db/src/skill-sql.ts` exporting `jobListsSkillKey(key: string): SQL` and `jobMentionsTerms(terms: string[]): SQL`; export from `packages/db/src/index.ts`. Both take values already normalised by `@ever-hust/utils`, because `packages/db` does not depend on utils and the migrate image builds it alone (`.deploy/web/Dockerfile:65`).
  - `jobListsSkillKey(key)`: `exists (select 1 from job_search_terms t where t.id = jobs.id and t.skill_keys @> array[$key])`, or, for a job with no side row, `exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(jobs.skills) = 'array' then jobs.skills else '[]'::jsonb end) s where lower(trim(s)) = lower(trim($raw)))`. Pass `$raw` (the skill as typed) beside the key.
  - `jobMentionsTerms(terms)`: `exists (select 1 from job_search_terms t where t.id = jobs.id and t.terms @> $terms::text[])` (`sql.param`).
- Modify: `apps/web/app/api/v1/jobs/route.ts:96-106` (`skills=`: OR of `jobListsSkillKey` per skill; meaning unchanged)
- Modify: `packages/ai/src/tools/search-jobs.ts:122-130` (per the Decisions: per skill, `jobListsSkillKey`, OR `jobMentionsTerms(textTermsOf(alias))` for each alias whose `textTermsOf` is not null; the `skills` field and tool descriptions say "jobs that list or mention any of these skills; for a skill under 3 letters (Go, R) use keywords")
- Modify: `.claude/rules/api-routes.md` (v1 `skills=` ignores case and separators), `.claude/rules/ai-chat.md` (the searchJobs skills meaning)
- Test: `packages/ai/src/tools/search-jobs.test.ts`, `apps/web/lib/__tests__/v1-jobs-work-mode.test.ts` (rename to `v1-jobs-filters.test.ts` and add the cases), `packages/triggers/src/work/fill-search-terms.integration.test.ts` (a filter case on real SQL: `Python` finds a job listing `python`, `Node.js` one listing `node-js`, and a job with no side row listing `Python`)

**Interfaces:**
- Consumes: `normalizeSkill`, `skillAliases`, `textTermsOf` (Task 1); the side table (Task 3).

- [x] **Step 1: Failing tests.** v1 `skills=Node.js` builds `jobListsSkillKey` with key `"node js"`; `searchJobs({ skills: ["Python"] })` builds listed-or-mentioned; `searchJobs({ skills: ["Go"] })` builds listed-only; the `@>` on `jobs.skills` is gone from both; the integration cases above.
- [x] **Step 2: Run** `pnpm test --selectProjects ai --selectProjects web-lib --testPathPatterns "search-jobs|v1-jobs"` and the fill integration test. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** the Step 2 commands. Expected: PASS.
- [x] **Step 5: Commit** `fix(search): skills filters ignore case and separators, and chat search finds skills in the posting's text`.

### Task 5: Best for me matches skills in a job's text

**Files:**
- Modify: `apps/web/lib/match-profile.ts:85-92` (`MatchProfile.skills` becomes `{ keys: string[]; raws: string[]; textTerms: string[][] }[]`, one entry per distinct user skill: `keys` = `normalizeSkill` of each alias, `raws` = each alias lower-cased and trimmed, `textTerms` = each non-null `textTermsOf(alias)`. Profile skills first, then CV, then up to 10 skills to use, at most `MATCH_SKILLS_MAX` = 100 skills)
- Modify: `apps/web/lib/best-for-me.ts` (`selectBestForMe` builds a `skill_points(id, points)` CTE with `db.$with` and left-joins it on `jobs.id`. `profileMatchScore(p: MatchProfile, skillPoints: SQL | null): SQL | null` takes `coalesce(skill_points.points, 0)` in place of today's skills term, keeping its use in both SELECT and ORDER BY)
- Modify: `.claude/rules/web-ui.md` (the Best for me points line), `apps/docs/src/content/docs/guide/jobs-canvas.mdx:24` (skills found in the posting count, not only listed ones)
- Test: `apps/web/lib/__tests__/match-profile.test.ts`, `apps/web/lib/__tests__/best-for-me.test.ts`, `apps/web/lib/__tests__/best-for-me.integration.test.ts`

**Interfaces:**
- Consumes: Task 1; the side table (Task 3).
- The CTE, with parallel arrays passed by `sql.param` (Postgres rejects ragged 2-D arrays, so each alias's terms travel as one string joined by `"|"`, which no term contains):
  - `text_hits(id, skill)`: `select t.id, a.skill from unnest($textTerms::text[], $textSkill::int[]) a(words, skill) join job_search_terms t on t.terms @> string_to_array(a.words, '|')` (uses the GIN index; the review saw a Bitmap Heap Scan).
  - `common(skill)`: skills whose `count(distinct id)` in `text_hits` exceeds `MENTION_UBIQUITY_MAX` × `(select count(*) from job_search_terms)`; `MENTION_UBIQUITY_MAX = 0.2` lives in `best-for-me.ts`.
  - `listed_hits(id, skill)`: `select t.id, k.skill from unnest($keys::text[], $keySkill::int[]) k join job_search_terms t on t.skill_keys @> array[k.key]`, union the fallback for jobs with no side row: `lower(trim(s)) = any(raws)` over `jobs.skills`, as today.
  - `skill_points(id, points)`: `least(7, count(distinct skill)) * 5` over `listed_hits` union `text_hits` minus `common` skills.

- [x] **Step 1: Failing tests.** A profile with skills `["Kubernetes", "Go", "Generative AI (GenAI)", "Vendor Risk Management", "C#"]`:
  - a job with no listed skills whose description says "Kubernetes and GenAI" earns 10 skill points;
  - a description saying "go to market" earns 0;
  - a job listing `go` earns 5;
  - a description "product management, vendor onboarding, risk reviews" earns 0;
  - a description "Strong C# skills" earns 5;
  - a job with no side row listing `kubernetes` earns 5 (Review Focus 4).
  With 10 jobs whose descriptions say "communication" and a profile skill "Communication", none earns text points and one listing `Communication` earns 5. `best-for-me.test.ts` checks `MATCH_SKILLS_MAX` and the "|" join.
- [x] **Step 2: Run** `pnpm test --selectProjects web-lib --testPathPatterns "match-profile|best-for-me.test"` and the Best for me integration test (`BEST_FOR_ME_IT_DATABASE_URL`). Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run** the Step 2 commands, `pnpm check-types`, `pnpm lint`. Expected: PASS.
- [x] **Step 5: Measure** on 48,000 synthetic jobs with side rows (the Prototype's generator, with a vocabulary of a few thousand words so terms are sparse like production's) for a 100-skill profile: the median of 5 runs of `EXPLAIN ANALYZE` on the Best for me query. Expected: under 300 ms. If it's over, lower `MATCH_SKILLS_MAX` until it isn't, and record both numbers here.
  - Measured 2026-12-08 on local Postgres 18 (48,000 synthetic jobs, 3,000-word Zipf vocabulary, ~580 words each, 12% with listed skills; 1,046 terms per job on average, a 156 MB terms index; 100 profile skills: 3 at 50%, 5 at 6–11%, the rest at 0.5–4.5% of jobs, denser than production). Median of 5 calls of `selectBestForMe`, without `auto_explain`: 100 skills 319 ms, 80 skills 298 ms, 60 skills 267 ms. `MATCH_SKILLS_MAX` set to 80. With `auto_explain` timing on, 100 skills ran 350–380 ms, most of it de-duplicating about 235,000 text hits; counting distinct pairs with `distinct` and `union` (hash) instead of `count(distinct …)` (sort, spilling to disk) took about 25 ms off.
- [x] **Step 6: Commit** `feat(best-for-me): match skills in a job's title and description, not only its listed skills`.

### Task 6: Whole-branch check and rollout

- [x] `pnpm check-types`, `pnpm lint`, `pnpm test` with payments unset and `true`, every opt-in Postgres integration test, and the full Playwright suite on a dev server. The seed writes no side rows, so dev and e2e databases exercise the fallback unless `POST /api/cron/fill-search-terms` is called; the integration tests cover the side table.
- [x] Fresh whole-branch review on the most capable model, with this plan's Review Focus; fix Critical and Important findings test-first.
- [x] Release notes:
  - **Schema:** the push creates `job_search_terms` and its two GIN indexes. They start empty, so no table rewrite and no lock on `jobs`. The migrate hook runs before the web pods.
  - **After the deploy:** suspend the jobs-sync schedules, call `POST /api/cron/fill-search-terms` until `remaining` is 0, then resume them. The sync only writes rows it changes, so it can't fill the backlog, but suspending avoids contention while the fill runs.
  - **Scores:** the evaluation's `cv_match` line changed, so new scores may move. Stored scores aren't marked stale.
  - **Ranking:** Best for me ranks more jobs by skills, since most jobs list none.
  - **Search:** chat skills search also finds skills in the posting's text.
  - **Cleanup:** deleting a job now also deletes its `job_search_terms` row in the same batch.
  - **Rebuild:** the fill writes only missing rows. After a later change to `jobSearchTerms` or `jobSkillKeys`, or a rollback past this release and forward again, suspend the syncs, `TRUNCATE job_search_terms`, and fill again (`docs/internal/CRON_ENDPOINTS.md`).
  - **Skills cap:** Best for me ranks on up to 80 of a user's skills (was 30), measured against the 300 ms budget (Task 5 Step 5).
- [x] After the fill, the home-cluster session runs a read-only `EXPLAIN ANALYZE` of the Best for me query for the owner's profile. It reports the time (budget 300 ms), the skills the ubiquity guard dropped, and a sample of 20 jobs that gained skill points. The precision target is at least 8 mentions in 10 being requirements, as in the research sample. Also a read-only `EXPLAIN ANALYZE` of a skills-only chat search (`searchJobs({ skills: ["Python"] })`): its OR'd `EXISTS` filters can't become semi-joins (the review's open performance point), and of `GET /api/v1/jobs?skills=Python`, which no longer uses `jobs_skills_gin_idx`. Both lookups are `jobs.id in (select …)` (35 ms against 145 ms for a correlated `exists`, on 48,000 synthetic jobs). Also report how many jobs still lack a side row, since Best for me's fallback scans `jobs` for them.
  - **Result (home-cluster, 2026-12-07 UTC).**
    - Deploy: home-cluster commit `d7ba533d`, upgraded at 21:15. The migrate hook created the table and both indexes.
    - Fill: one call wrote 48,649 rows in 97 s (`pruned: 0, remaining: 0`). After the 21:30 keyword sync, jobs and side rows matched at 48,661 each, with 0 jobs missing a row and 0 orphans.
    - Ubiquity guard: dropped none of Jason's skills. The most mentioned were Python 9.5%, SQL 5.4%, CI/CD 4.8%.
    - Precision: 20 of 20 sampled mentions were real requirements or the stated stack (target 8 of 10).
    - Timings (warm, the second `EXPLAIN ANALYZE` and the psql wall time):
      - v1 `skills=Python`: 59 ms, within budget.
      - Best for me for Jason (80 skills): 619 ms. **Over the 300 ms budget.**
      - Chat `searchJobs({ skills: ["Python"] })`: 409 ms, with a 268 ms count query. **Over budget.**
    - Where Best for me's time goes:
      - With the skill term zeroed the query takes about 420 ms. The base query (a full scan scoring every job, then a top-N sort, `2026-12-06-best-for-me-ranking.md`) is over budget before skills. It was never timed in production before this release, so no v0.3.8 baseline exists.
      - The skill points add about 200 ms. About 84 ms of that is the fallback branch for jobs without a side row, which scans `jobs` and now finds none.
      - `jobs` is 250 MB against 128 MB of `shared_buffers`, so cache explains part of the gap from the synthetic measurement.
    - searchJobs: the filter and top-N sort finish by 117 ms, but the Limit node reports 407 ms. Not explained yet.
    - Follow-up: the two budget misses need their own plan; none is written yet.

## Later

- Trommel: check whether Dice, BuiltIn, LinkedIn or Himalayas expose skills or tags that their plugins drop (3,596, 3,453, 3,363 and 3,710 recent jobs, none with skills).
- Show "Skills this posting mentions" on the job card or detail panel from `job_search_terms`.
- HTML-escaped job titles (`&amp;`): separate fix, tracked in the handoff.
- Weight a mention under a "Preferred" or "Nice to have" heading lower (5–8% of first mentions are hedged; career-ops reads those sections separately).
- Ordinary words that are also skills (Flux, RAG, REST, Swift, Excel) and `.NET` matching a domain such as `example.net`: a capital-letter check like `keyword-evidence.ts` uses, if the precision sample shows them misfiring.
- Seed `job_search_terms` for dev and e2e databases.
- From the whole-branch review (Minor, not fixed): a failed side write for an updated job leaves its old row, which the fill never rewrites (it fills only missing rows); "<3 years … >5 years" loses the text between the brackets, `Python+SQL` is one word, and `IT Support` matches "does it support"; job alerts (`packages/triggers/src/work/job-alerts.ts`) still match skills exactly and case-sensitively.

## Decisions (settled 2026-12-07 from the research above)

- **The chat's `searchJobs` skills filter matches listed OR mentioned skills.** Listed-only sees 9.4% of recent jobs, and the text recovers 90% of listed skills, so a chat user asking for "Python jobs" gets about 5 times more (2,536 recent jobs mention Python). Mentions are real requirements about 7 times in 10 and relevant about 9 in 10, and the evaluation then judges each job. The tool description says "list or mention". Skills under 3 characters (Go, C, R, AI) match listed skills only, and the description tells the model to use `keywords` for them. v1 `skills=` stays listed-only, since its meaning is a public contract. Built in Task 4, after the side table exists.
- **A description mention counts the same as a listed skill in Best for me (5 points, cap 7), with one guard.** For specific skills, mentions are as reliable as the boards' own tags, which carry their own noise ("English Proficiency (Spoken)", "Effective Communication"). Down-weighting would sink the 90% of jobs that list nothing below the boards that tag everything. The guard: a skill whose mentions cover more than `MENTION_UBIQUITY_MAX` = 20% of jobs with a `job_search_terms` row counts only when listed. Generic words found in about half of postings (Communication, Excel) can't tell jobs apart; Python, the most common technical skill, is at 11%. The guard comes from the same per-skill index lookups, so it costs no extra scan. The review's concern that long descriptions would all reach the cap doesn't hold: only 1,050 of 22,441 recent jobs (4.7%) mention 5 or more of the owner's skills.
- **Hedged mentions ("nice to have", "Preferred Qualifications") count like the rest for now.** At 5–8% (lower bound) they don't justify parsing sections yet. Later: weight mentions under a preferred heading lower, as career-ops does.
- **Execution:** native with one whole-branch review, as for the work-mode plan. Tasks 2 to 5 consume Task 1's interface; Tasks 4 and 5 also need Task 3's table.
