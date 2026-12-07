import { sql, type SQL } from "drizzle-orm";
import { jobs } from "./schema/jobs";
import { jobSearchTerms } from "./schema/job-search-terms";

/*
 * Skill filters on `jobs`. Each lookup is `jobs.id in (select … where … @> …)`, not a correlated
 * `exists`: under the filters' OR, Postgres 18 runs it once through the GIN index (35 ms on 48,000
 * jobs, against 145 ms for the correlated form). Both take values already normalised by `@ever-hust/utils`
 * (`normalizeSkill`, `textTermsOf`): SQL never tokenises text, and this package does not depend on
 * utils, because the migrate image builds it alone.
 */

/**
 * The job lists the skill: its `job_search_terms.skill_keys` holds `key`, or, for a job with no
 * side row yet, a stored skill equals `raw` ignoring case and surrounding space.
 */
export function jobListsSkillKey(key: string, raw: string): SQL {
  return sql`(${jobs.id} in (select ${jobSearchTerms.id} from ${jobSearchTerms} where ${jobSearchTerms.skillKeys} @> array[${key}]::text[])
    or (not exists (select 1 from ${jobSearchTerms} where ${jobSearchTerms.id} = ${jobs.id})
      and exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(${jobs.skills}) = 'array' then ${jobs.skills} else '[]'::jsonb end) as s(skill)
        where lower(btrim(s.skill)) = lower(btrim(${raw})))))`;
}

/** The job's title, listed skills or description holds every one of `terms` (words or word pairs). */
export function jobMentionsTerms(terms: string[]): SQL {
  return sql`${jobs.id} in (select ${jobSearchTerms.id} from ${jobSearchTerms} where ${jobSearchTerms.terms} @> ${sql.param(terms)}::text[])`;
}
