# Skill synonyms and word-subset matches: research (2026-12-08)

Read-only research for one Assay decision. Nothing tracked was edited. Scratch scripts lived in the session scratchpad, outside the repo. Code at `develop` `258821d`.

## Recommendation

1. **Add synonyms when a user's skill is read (query time). Leave the stored keys alone.** Add a curated list of equivalence groups in `packages/utils/src/skill-synonyms.ts`, and have `skillAliases()` add the other members of any group that an alias belongs to. Every matching path already loops over `skillAliases`, and each alias is its own GIN `@>` probe, so SQL can still use the index. **No `job_search_terms` rebuild is needed**, and an edit to the list takes effect at the next deploy.
2. **Handle word-subset false positives with two small lists in the same file.**
   - `COMPOUND_SKILLS`: job-skill phrases that name something different from their head word (`react native`, `snowflake schema`). In `jobSkillMatches`, the word-subset branch refuses a job key that contains a compound phrase holding the alias, unless the alias is that compound.
   - `TEXT_UNSAFE_KEYS` (`net`): `textTermsOf` returns null for these, so `.NET` stops matching the word "net" in prose. The listed-skill subset gate stays unchanged, so `.NET` still matches `ASP.NET`.
3. **Use no taxonomy.** None of them is worth adopting here (section 3).
4. **Defer** the one fix that would need a rebuild: React matching the bare word "react" in React Native prose or skill lists inside SQL (Best for me `text_hits`, searchJobs `jobMentionsTerms`). If it is wanted later, rebuild in place, not with TRUNCATE (section 5).

## 1. How a skill becomes a key, and every place matching happens

### Tokenizer (`packages/utils/src/skill-terms.ts`)

- `skillWords` (`:29-35`) applies NFC, lowercases, then splits on anything that is not a letter, mark, digit, `+` or `#` (`WORD_SEPARATOR`, `:18`). `.NET` becomes `["net"]`, `C#` becomes `["c#"]`, `Node.js` becomes `["node","js"]`, and `ReactJS` becomes `["reactjs"]`.
- `normalizeSkill` (`:38-40`) joins the words with a space. This is the key, for example `"node js"`.
- `skillAliases` (`:46-64`) returns the skill itself, plus the text outside one balanced `(...)`, plus the bracketed text when it is a single word that is not a level word. `Generative AI (GenAI)` gives three names. **This is the only alias mechanism. There is no synonym table.**
- `textTermsOf` (`:75-83`) returns the terms that prose must contain:
  - For a one-word alias, the word itself. It returns null when the word is letters and digits only and shorter than 3 characters (`MIN_TEXT_SKILL_LENGTH`, `:7`): Go, R, C, AI, S3, JS, ML.
  - For a longer alias, its adjacent word pairs.
- `jobSearchTerms` (`:90-103`) builds a job's `terms` from the distinct words and adjacent pairs of the title, **each listed skill**, and the first 20k characters of the description.
- `jobSkillKeys` (`:106-112`) builds a job's `skill_keys` as `normalizeSkill` of each listed skill. **Job skills are not split with `skillAliases`**, so `Go (Golang)` is stored as `"go golang"`.
- `jobSkillMatches` (`:119-127`) runs in TS only. For some alias of the user's skill it is true when either:
  - the job key equals the alias key, or
  - the alias may match text (`textTermsOf` is not null) and every word of the alias is in the job skill's words. This is the "Azure in Microsoft Azure" rule. It applies in one direction only.
- `textMentionsSkill` (`:130-135`) is true when some alias has all of its `textTermsOf` in the term set.

### Writers

- Sync: `packages/triggers/src/ingest/job-store.ts:726` `writeSearchTermsFor` → `{terms: jobSearchTerms(job), skillKeys: jobSkillKeys(job.skills)}`. On conflict it either updates (sync) or skips (fill) (`:730-739`).
- Backfill: `packages/triggers/src/work/fill-search-terms.ts:30-61` `runFillSearchTerms` writes only jobs that have no row (`"skip"`), flushes the GIN pending lists per batch, then prunes rows whose job is gone.
- Table: `packages/db/src/schema/job-search-terms.ts`. It has `terms text[]` and `skill_keys text[]`, each with a GIN index.

### Matchers

| Where | Path | How |
| --- | --- | --- |
| `packages/db/src/skill-sql.ts:15-17` `jobListsSkillKey` | SQL | `skill_keys @> array[key]`, **exact key only** |
| `packages/db/src/skill-sql.ts:30-38` `jobListsAnySkill` | SQL | jobs with no side row: `lower(btrim(stored)) = lower(btrim(typed))` |
| `packages/db/src/skill-sql.ts:41-43` `jobMentionsTerms` | SQL | `terms @> textTermsOf(alias)`. Terms include the words of the listed skills, so **SQL's word-subset matching happens here** |
| `packages/ai/src/tools/search-jobs.ts:14-27` `skillsCondition` | SQL | key of the typed skill, plus `jobMentionsTerms` per alias, plus `jobListsAnySkill(typed)` |
| `apps/web/app/api/v1/jobs/route.ts:101-104` | SQL | key plus raw fallback only (no text) |
| `apps/web/lib/match-profile.ts:104-125` `rankingSkills` | input to Best for me | per alias: `keys`, `raws`, `textTerms`. An alias belongs to the first skill that has it |
| `apps/web/lib/best-for-me.ts:155-200` `skillPointsTable` | SQL | `listed_hits` (exact `skill_keys @>` per alias key, plus raw for missing rows) and `text_hits` (`terms @>`), except skills mentioned in more than 20% of jobs (`MENTION_UBIQUITY_MAX`, `:12`). Each skill scores 5 points, capped at 7 skills |
| `packages/ai/src/evaluation/scoring.ts:322-342` `cvSkillOverlap` | TS | `jobSkillMatches` per job skill. The ratio is matched over the distinct job keys |
| `packages/ai/src/tools/evaluate-job.ts:153-160` `overlapLine` | TS | when there are no listed skills: `textMentionsSkill` over title and description |
| `packages/ai/src/tools/generate-cover-letter.ts:84`, `interview-prep.ts:81-82` | TS | `jobSkillMatches` |

(The kickoff says `jobListsSkill`. No such symbol exists. The word-subset rule it describes is `jobSkillMatches`. `jobListsSkillKey` is exact-key only.)

### Both observed failures, reproduced

I ran the real functions with `node --experimental-strip-types` (Node 26.14) on a scratch script that imports `packages/utils/src/skill-terms.ts`. Output, in the form user | job → result:

```
PostgreSQL | Postgres       jobSkillMatches=false  textMentionsSkill(job terms)=false   CONFIRMED miss
Postgres   | PostgreSQL     false / false
React      | React Native   jobSkillMatches=true   textMentionsSkill=true               CONFIRMED false positive
React      | ReactJS        false     Go | Golang  false     S3 | Amazon S3  false
Kubernetes | K8s            false     AWS | Amazon Web Services  false   GCP | Google Cloud Platform  false
Snowflake  | Snowflake Schema true  (false positive)
.NET       | Net Promoter Score true (false positive); textTermsOf(".NET") = ["net"]
.NET in prose "Grow net revenue ..." → textMentionsSkill = true (false positive in every description path)
React in prose "Build our app in React Native." → true (false positive)
Java | JavaScript false, C | C# false, C | C++ false, C | Objective-C false, R | R Programming false   (already correct)
SQL | SQL Server / T-Sql / Pl/Sql true; Spring | Spring Boot true; CSS | Tailwind CSS true (defensible: narrower forms)
```

The other pairs in the kickoff are already safe. Java and JavaScript are different words. C, Go and R are under 3 letters, so they match only an exact listed key and never take part in subset or text matching. **The real false positives are React → React Native, Snowflake → Snowflake Schema, and `.NET` → any "net" in prose.** The `.NET` case is the worst. It fires on descriptions, and about 9 in 10 jobs are matched only through their descriptions.

## 2. Data checked

- `assay-it-pg` (port 55450, Postgres 18), all queries read-only (`set default_transaction_read_only=on`):
  - `perf_test`: 48,000 jobs, of which 4,299 list skills; 48,600 side rows. **It is synthetic**, with 59 distinct skills (fortinet, kubernetes, postgresql, ...). It is useless for alias validation and was used only for a timing probe.
  - `hust_test`: 0 jobs.
- **Real skill forms come from Trommel's dated BuiltIn captures** (`trommel/packages/plugins/source-builtin/__tests__/fixtures/*.2026-12-07.html`). I parsed them with the plugin's own `cardSkills` logic (`builtin.service.ts:144-156`) through cheerio: 124 cards, 1,573 entries, 523 distinct. (F27 reports 125 cards. Its count includes one card my selector did not reach, or it counts differently.) Forms relevant to aliases:
  - `Postgres` ×15, with no plain `PostgreSQL` anywhere.
  - `AWS` 46 and `Amazon Web Services (Aws)` 2.
  - `GCP` 14, `Google Cloud Platform` 3, `Google Cloud Platform (Gcp)` 1.
  - `Kafka` 12 and `Apache Kafka` 11.
  - `Airflow` 10 and `Apache Airflow` 3.
  - `Redshift` 7 and `Amazon Redshift` 6.
  - `Amazon S3` 5, `Aws S3` 4, `S3` 1.
  - `Nifi` 3 and `Apache Nifi` 2.
  - `Emr` 8 and `Amazon Emr` 1.
  - `Amazon Eks` 3 and `Aws Eks` 1.
  - `Athena`: `Amazon Athena` 2 and `Aws Athena` 1.
  - `Glue` 8 and `Aws Glue` 6.
  - `DynamoDB` 8 and `Amazon Dynamodb` 1.
  - `SQL Server` 3 and `Microsoft Sql Server` 2.
  - `T-Sql` 3 and `Transact-Sql` 1.
  - `Llms` 3, `Large Language Models (Llms)` 2, `Large Language Models` 1.
  - `Rest` 8, `Rest Apis` 8, `Restful Apis` 2.
  - `Ci/Cd` 33 and `Continuous Integration/Continuous Delivery (Ci/Cd)` 1.
  - `Tailwind` 3 and `Tailwind Css` 1.
  - `Infrastructure As Code` 4 and `Infrastructure-As-Code` 1. These already normalize equal.
  - `Etl/Elt` 2 and `Elt/Etl` 1.
  - `Rag` 1 and `Retrieval-Augmented Generation (Rag)` 1.
  - `Aks` 1 and `Azure Kubernetes Service (Aks)` 1.
  - `Oauth` 2 and `Oauth2` 1.
  - `React Native` 1, `Snowflake Schema` 1, `Next.Js` 4, `Node.js` 5, `.Net` 4, `Visual Studio .Net` 1, `C/C++` 2, `Unix/Linux` 2.
- **Effect of the prototype on the BuiltIn cards.** This used a scratch reimplementation of the design in section 4. The same metric as `cvSkillOverlap` was computed on the same 124 cards:

| Profile (15 skills) | median before → after | mean before → after | cards changed | entries flipped |
| --- | --- | --- | --- | --- |
| software (TS, React, Node.js, PostgreSQL, AWS, Docker, K8s, Python, GraphQL, Redis, Kafka, Terraform, Git, CI/CD, Go) | 20.0% → 21.7% | 23.8% → 24.8% | 14 | Postgres +15, React Native −1 |
| data (Python, SQL, Spark, Airflow, Snowflake, dbt, AWS, Redshift, Kafka, Databricks, PostgreSQL, Docker, Git, Tableau, GCP) | 16.7% → 20.8% | 22.7% → 24.0% | 19 | Postgres +15, Google Cloud Platform +3, Snowflake Schema −1 |

The effect is small but correct. I chose the profiles myself, so they are not F27's exact profile.

- **Probe cost** on `perf_test` (`EXPLAIN ANALYZE`, `unnest` of keys joined with `@>`):
  - 30 keys: 6.6 ms on `skill_keys` and 11.5 ms on `terms`.
  - 90 keys: 5.3 ms and 13.1 ms.

  Tripling the probes is noise here. Production differs: its cache and disk state caused the 7,412-page read in `skill-sql.ts:22`. So measure there with `EXPLAIN (ANALYZE, BUFFERS)` before release.

## 3. Taxonomies: should Assay adopt one?

| Source | What it gives | Licence (checked 2026-12-08 unless noted) | Fit |
| --- | --- | --- | --- |
| Lightcast Skills (formerly EMSI Open Skills) | 34,000+ skills with categories, plus a skills-extraction API | The "Open Skills" access page now leads to a sales or contact form. Free full access is offered to **nonprofits** ("register … full access, free of charge"). Commercial API use is by agreement. Browsing is free. (lightcast.io/open-skills, lightcast.io/open-skills/access) | Best synonym coverage for tech, but it is an API behind an account, its terms are unverified for a public commercial fork, and Assay would need an extraction step at sync. Too heavy |
| ESCO v1.2.1 (EU, last updated 10/12/2025) | ~13,900 skills with `altLabels` (synonyms, abbreviations, spelling variants), in 28 languages, as a CSV download | Commission Decision 2011/833/EU: free reuse for any purpose. Requires the notice "This service uses the ESCO classification of the European Commission", and modified versions must be marked (esco.ec.europa.eu FAQ) | Licence is clean. But skills are phrased as competences ("use PostgreSQL"? *not verified*), and coverage of tools like Postgres or k8s is thin and slow to update. Usable later as a source to mine aliases from |
| O*NET 31.0 Technology Skills / Hot Technologies | Commodity tool names mapped to UNSPSC classes ("PostgreSQL" under database software) | CC BY 4.0, with attribution and a note of changes required (onetcenter.org/license_db.html) | Gives canonical names, but **no alias column** (from memory, not re-fetched). Does not answer "Postgres = PostgreSQL" |
| Stack Overflow tag synonyms | Community-curated synonym pairs (`postgres` → `postgresql`, `reactjs` → `reactjs`, ...), the best fit for tech terms | CC BY-SA 4.0 (share-alike) for contributions (stackoverflow.com/help/licensing). Since 2024 the data dumps have been gated behind an account and terms. *2026 dump terms not re-verified; web search was failing in this session* | Mining a list from it brings ShareAlike onto the alias file. Fine for a hand-checked list that cites it, awkward if copied in bulk |
| LinkedIn Skills Graph | ~39k skills | Proprietary. No public dataset or licence | Not available |

**Verdict: a curated list of about 40 groups.**
- The failures come from a few dozen tech spellings in the data seen (section 2).
- Every taxonomy either lacks the aliases that matter (O*NET), is weak on tools (ESCO), sits behind a contract (Lightcast, LinkedIn), or carries share-alike terms (Stack Overflow).
- Adopting one would also bring broader/narrower semantics. That is a scoring-policy change, not a fix.

Keep the list hand-written and justified case by case. Do not copy entries from SO in bulk.

## 4. Design

### Where it lives and its shape

Put it in `packages/utils/src/skill-synonyms.ts`, re-exported from `skill-terms.ts`. It must stay in utils because `@ever-hust/db` must not depend on utils (`skill-sql.ts:10-11`).

```ts
/** Each group names one skill. Every member is another name for every other; no member is in two groups. */
export const SKILL_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["PostgreSQL", "Postgres"], ...
];
/** Job-skill phrases that are a different skill from the alias inside them: "React" ≠ "React Native". */
export const COMPOUND_SKILLS: readonly string[] = ["React Native", "Snowflake Schema"];
/** Keys too common as plain words to find in prose ("net" from ".NET"). Still match listed skills. */
export const TEXT_UNSAFE_KEYS: ReadonlySet<string> = new Set(["net"]);
```

- **Equivalence only. No directed "implies" edges** (PySpark → Spark, SwiftUI → Swift). Directed edges change what a match means, and that is a scoring decision for the owner.
- **Canonicalization point: query time, inside `skillAliases`.** For each alias key found in the group map, append the other members, de-duplicated by key. Effects on each path:
  - Search: `skillsCondition` gets the alias text probes for free. Add `jobListsSkillKey` for each alias key, not only the typed skill (`search-jobs.ts:19`). Pass aliases, not only typed names, to `jobListsAnySkill`.
  - Best for me: `rankingSkills` already uses keys, raws and text terms per alias. Its first-owner rule also merges a user's `Postgres` and `PostgreSQL` into one skill, so there are no double points.
  - Evaluation, cover letter and interview prep go through `jobSkillMatches`, which loops over `skillAliases`.
  - `/api/v1/jobs` (`route.ts:104`) should map aliases too.
- **Why not canonicalize at key generation?**
  - It needs a rebuild for every list edit.
  - Description text would still need query-time aliases, or canonical words injected into `terms`, which also means a rebuild.
  - The raw fallback for jobs with no side row (`jobListsAnySkill`, the `missing` CTE) compares stored strings and would still need aliases.
  - Query time is index-friendly anyway: one GIN `@>` probe per alias.
- **Exceptions:**
  - In `jobSkillMatches`'s subset branch: refuse when the job key, padded with spaces, contains a `COMPOUND_SKILLS` key that itself contains the alias key and differs from it. `React` against `React Native` is false. `React Native` against `React Native` is true. `React` against `React, React Native` is true, because those are separate list entries.
  - In `textTermsOf`: return null for `TEXT_UNSAFE_KEYS`.
  - Keep the subset gate in `jobSkillMatches` on the *unpatched* textTermsOf test, so `.NET` still matches `ASP.NET` and `.NET Core`. (The prototype used one gate for both and lost `.NET` → `ASP.NET`. Keep the two gates separate.)
  - Add the group `[".NET", "dotnet"]`. **Decide:** whether `.NET Core`, `ASP.NET` and `.NET Framework` count as `.NET`. The subset rule already covers them for listed skills. For prose, give `.NET` text aliases `asp net`, `net core` and `net framework` as pairs, so `.NET` users keep some description matching.
- **Known gap, deferred: the text path for compounds.** Best for me's `text_hits` and searchJobs' `jobMentionsTerms` find the word `react` in a job whose description or skill list says only "React Native". A set of terms cannot tell "react" alone apart from "react" inside "react native". The fix is a tokenizer change: `jobSearchTerms` would omit the head word of an occurrence that is part of a compound and keep the pair. That needs a rebuild. Ship it only if the owner wants it.

### Starter list (37 groups)

The count after each form is how often it appears in the BuiltIn data. "seen" means the group was confirmed in BuiltIn, "common" means it was added from general knowledge and not seen in this data.

| Group | Evidence |
| --- | --- |
| PostgreSQL, Postgres | Postgres 15 (seen) |
| JavaScript, JS, ECMAScript | JavaScript 15 (common) |
| TypeScript, TS | Typescript 17 (common) |
| Node.js, Node, NodeJS | Node.js 5 (common) |
| React, React.js, ReactJS | React 28 (common) |
| Vue, Vue.js, VueJS | Vue 2 (common) |
| Next.js, NextJS | Next.Js 4 (common) |
| Kubernetes, K8s | Kubernetes 18 (common) |
| Go, Golang | Go 15 (common). Also gives Go a text alias |
| AWS, Amazon Web Services | AWS 46 / 2 (seen) |
| GCP, Google Cloud Platform, Google Cloud | 14 / 3 (seen) |
| Azure, Microsoft Azure | 17 (subset already works one way, the group fixes the reverse) |
| S3, Amazon S3, AWS S3 | 1 / 5 / 4 (seen) |
| Kafka, Apache Kafka | 12 / 11 (seen) |
| Spark, Apache Spark | Spark 21 (common) |
| Airflow, Apache Airflow | 10 / 3 (seen) |
| NiFi, Apache NiFi | 3 / 2 (seen) |
| Flink, Apache Flink | 3 (seen) |
| Redshift, Amazon Redshift | 7 / 6 (seen) |
| DynamoDB, Amazon DynamoDB | 8 / 1 (seen) |
| EKS, Amazon EKS, AWS EKS | 3 / 1 (seen) |
| EMR, Amazon EMR | 8 / 1 (seen) |
| Athena, Amazon Athena, AWS Athena | 2 / 1 (seen) |
| Glue, AWS Glue | 8 / 6 (seen) |
| AKS, Azure Kubernetes Service | 1 / 1 (seen, bracketed) |
| SQL Server, Microsoft SQL Server, MSSQL | 3 / 2 (seen) |
| T-SQL, Transact-SQL | 3 / 1 (seen) |
| CI/CD, Continuous Integration/Continuous Delivery | 33 / 1 (seen) |
| LLM, LLMs, Large Language Models, Large Language Model | 3 / 2 / 1 (seen) |
| RAG, Retrieval-Augmented Generation | 1 / 1 (seen) |
| GenAI, Generative AI | Generative Ai 6 (seen) |
| ML, Machine Learning | Machine Learning 5 (common) |
| AI, Artificial Intelligence | 1 / 1 (seen) |
| REST, REST API, REST APIs, RESTful, RESTful APIs | 8 / 8 / 2 (seen) |
| Tailwind, Tailwind CSS | 3 / 1 (seen) |
| MongoDB, Mongo | 15 (common) |
| Elasticsearch, Elastic Search | 4 (common) |
| OAuth, OAuth2, OAuth 2.0 | 2 / 1 (seen). **Decide:** OAuth 1 vs 2 |
| C#, CSharp | 9 (common) |
| .NET, dotnet | 4 (common) |
| ETL/ELT, ELT/ETL | 2 / 1 (seen) |

Excluded on purpose:
- `SQL` = `PostgreSQL`/`MySQL`: these are different skills.
- `Java` = `J2EE`: narrower.
- `JS` alone is short, so it matches listed skills only, which is fine.
- `Ruby` = `Rails`: these are different skills.
- `Swift` = `SwiftUI`: directed.
- `Excel` = `MS Office`: directed.

Test each new member against `LEVEL_WORDS` and against words common in prose (`node`, `rest`, `glue`, `spark`, `go`).

**Risk: some members become text probes that are common English words:** `Node`, `REST`, `Glue`, `Spark`, `Athena`, `Mongo`. `rest` and `glue` will hit "the rest of the team" and "glue code". Two options:
- Mark them `TEXT_UNSAFE_KEYS`, so they match listed skills only.
- Keep them only as listed-key aliases.

My recommendation: `TEXT_UNSAFE_KEYS = {net, node, rest, glue, athena, spark?}`. **Decide:** whether to include `spark`. It already matches prose today as the typed skill.

### Rebuild procedure (only if the tokenizer or keys change)

The current runbook is in `docs/superpowers/plans/completed/2026-12-07-skill-matching.md:241`: suspend the syncs, `TRUNCATE job_search_terms`, then fill again.

- **Cost of TRUNCATE:** a brief ACCESS EXCLUSIVE lock. After it, every job falls to the raw fallback. Description and text matches disappear, and about 9 in 10 jobs list no skills, so Best for me and search lose most skill matches until the fill finishes. The `missing` CTE also covers every job, and Best for me switches to scanning `jobs`.
- **Fill cost:** about 1,330 ms per 250-row write on `perf_test`, plus about 255 ms of flush per batch (`ranking-speed.md:81`). That is about 5-7 s per 1,000 jobs, so about 2 min per 20k jobs, done in 300 s cron calls.
- **Better:** rewrite in place. Run a variant of `runFillSearchTerms` that walks `jobs.id` ascending from a cursor and calls `writeSearchTermsFor(ids, "update")` plus the flush per batch.
  - It has no gap: old rows serve until they are replaced.
  - It is idempotent and resumable: the output is a pure function of the stored job, so it can restart from any id.
  - It races safely with the sync, because both lock ids in ascending order (`job-store.ts:715-716`).
  - Still suspend the syncs for contention.
  - It costs the same as the fill, plus dead tuples. Run `VACUUM job_search_terms` afterwards.

**The recommended v1 (query-time synonyms) needs neither.**

### Tests that pin it

- `packages/utils/src/skill-terms.test.ts`, as a table:
  - PostgreSQL↔Postgres, both directions, through `jobSkillMatches` and `textMentionsSkill`.
  - Go→Golang (listed and text). Go→"go" listed only.
  - React vs React Native: false. React Native vs React Native: true.
  - Snowflake vs Snowflake Schema: false.
  - .NET vs ASP.NET: true. .NET vs prose "net revenue": false.
  - The existing cases unchanged: Java/JavaScript, C/C#/C++, Azure/Microsoft Azure, Vendor Risk Management vs Management.
- A data test on the list itself:
  - every member normalizes to a distinct non-empty key, and no key is in two groups;
  - no member is a level word;
  - every `COMPOUND_SKILLS` entry is at least 2 words;
  - every `TEXT_UNSAFE_KEYS` entry is a key of some member, or one of its words.
- `packages/ai/src/evaluation/scoring.test.ts`: `cvSkillOverlap(["PostgreSQL"], ["Postgres"])` gives 1.0.
- `packages/ai/src/tools/search-jobs.test.ts`: the condition has a probe per alias key.
- `apps/web/lib/__tests__/best-for-me.test.ts` and `match-profile`: a user with `Postgres` and `PostgreSQL` is ranked on one skill whose keys hold both.
- `packages/triggers/src/work/fill-search-terms.integration.test.ts`, on real SQL: `PostgreSQL` finds a job listing `Postgres` (key) and a job whose description says Postgres (text). `.NET` does not find a job saying "net revenue".
- Update `.claude/rules/ai-chat.md:47,74` and `web-ui.md:31` (rules now include synonyms), and add a row to `docs/upstream-review/deviations.md`.

## 5. Risks and what I could not verify

- **No production skill data was read** (out of scope). The forms come from BuiltIn captures only. BuiltIn is refused by robots in production (F13) until Trommel 0.7.0, so the skills production actually holds come from jobsbylevel (62.3% of its rows list skills, per F28). **jobsbylevel's spelling of these skills is unchecked.** Before freezing the list, run a read-only `select lower(s), count(*) … group by 1` on the standby, which belongs to the plan.
- `perf_test` is synthetic (59 skills), so its timing says nothing about production plan shapes. Best for me's probe count grows with aliases: up to 80 skills (`MATCH_SKILLS_MAX`) times about 2-3 aliases. Measure with `EXPLAIN (ANALYZE, BUFFERS)` on the standby with a real profile.
- Common-word aliases (rest, glue, node, spark) can add text false positives; see the `TEXT_UNSAFE_KEYS` decision above.
- Taxonomy facts:
  - Lightcast's commercial terms were not read; the page routes to sales.
  - The current Stack Overflow dump access terms and O*NET's lack of an alias column are from memory, because web search failed in this session ("Web search cancelled", four tries).
  - ESCO's licence text and O*NET's CC BY 4.0 were fetched and confirmed.
- F27 says "15 of 125 cards". I measured 15 `Postgres` entries over 124 parsed cards, so the counts agree up to one card.
- The React → React Native text path stays wrong in v1. Fixing it needs the tokenizer change and an in-place rebuild.

## Commands run (summarized)

- `node --experimental-strip-types <scratch>/probe.ts`, `probe2.ts`: real `skill-terms.ts` functions on 57 pairs and 2 prose cases (results above).
- `node <scratch>/bi.cjs`: parsed the BuiltIn fixtures with Trommel's cheerio, giving `cards 124 entries 1573 distinct 523` and the frequency list.
- `node --experimental-strip-types <scratch>/proto.ts`: the prototype design against the BuiltIn cards (the table in section 2).
- `docker exec assay-it-pg psql … set default_transaction_read_only=on; …`: job counts, the distinct skills in perf_test, and `EXPLAIN ANALYZE` probes for 30 vs 90 keys.
- webfetch: the lightcast.io open-skills and access pages, onetcenter.org/license_db.html, the esco.ec.europa.eu download and FAQ pages, and stackoverflow.com/help/licensing.
