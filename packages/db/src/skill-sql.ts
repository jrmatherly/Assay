import { sql, type SQL } from "drizzle-orm";
import { jobs } from "./schema/jobs";
import { jobSearchTerms } from "./schema/job-search-terms";

/*
 * Skill filters on `jobs`. Each index lookup is `jobs.id in (select … where … @> …)`, not a correlated
 * `exists`: under the filters' OR, Postgres 18 runs it once through the GIN index (35 ms on 48,000
 * jobs, against 145 ms for the correlated form). `jobListsSkillKey` and `jobMentionsTerms` take
 * values already normalised by `@ever-hust/utils` (`normalizeSkill`, `textTermsOf`); `jobListsAnySkill`
 * takes the skills as typed and compares them with `lower(btrim(…))`. SQL never tokenises text, and
 * this package does not depend on utils, because the migrate image builds it alone.
 */

/** The job's `job_search_terms.skill_keys` holds `key`. */
export function jobListsSkillKey(key: string): SQL {
  return sql`${jobs.id} in (select ${jobSearchTerms.id} from ${jobSearchTerms} where ${jobSearchTerms.skillKeys} @> array[${key}]::text[])`;
}

/**
 * A job with no `job_search_terms` row yet lists one of `raws`: a stored skill equals one ignoring
 * case and surrounding space. One uncorrelated lookup for all the requested skills: one per skill,
 * correlated, cost about 98,000 each and pushed the query over the JIT thresholds (production
 * 2026-12-07). `skills` is guarded by `case`, since Postgres does not evaluate `and` in order.
 */
export function jobListsAnySkill(raws: string[]): SQL {
  const listed = sql`case when jsonb_typeof(j.skills) = 'array' then j.skills else '[]'::jsonb end`;
  return sql`${jobs.id} in (select j.id from ${jobs} j
    where jsonb_array_length(${listed}) > 0
      and not exists (select 1 from ${jobSearchTerms} t where t.id = j.id)
      and exists (select 1 from jsonb_array_elements_text(${listed}) as s(skill)
        where lower(btrim(s.skill)) in (select lower(btrim(r)) from unnest(${sql.param(raws)}::text[]) as r)))`;
}

/** The job's title, listed skills or description holds every one of `terms` (words or word pairs). */
export function jobMentionsTerms(terms: string[]): SQL {
  return sql`${jobs.id} in (select ${jobSearchTerms.id} from ${jobSearchTerms} where ${jobSearchTerms.terms} @> ${sql.param(terms)}::text[])`;
}
