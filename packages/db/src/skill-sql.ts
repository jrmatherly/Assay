import { and, gte, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { jobs } from "./schema/jobs";
import { jobSearchTerms } from "./schema/job-search-terms";

/*
 * Skill filters on `jobs`. Each index lookup is `jobs.id in (select … where … @> …)`, not a correlated
 * `exists`: under the filters' OR, Postgres 18 runs it once through the GIN index (35 ms on 48,000
 * jobs, against 145 ms for the correlated form). `jobListsAnySkillKey` and `jobMentionsTerms` take
 * values already normalised by `@ever-hust/utils` (`normalizeSkill`, `textTermsOf`); `jobListsAnySkill`
 * takes the skills as typed and compares them with `lower(btrim(…))`. SQL never tokenises text, and
 * this package does not depend on utils, because the migrate image builds it alone.
 */

/**
 * The job's `job_search_terms.skill_keys` holds one of `keys`: one GIN probe for every alias of every
 * skill, so the query doesn't grow with the alias count (a probe per skill once pushed searchJobs over
 * the JIT threshold).
 */
export function jobListsAnySkillKey(keys: string[]): SQL {
  return sql`${jobs.id} in (select ${jobSearchTerms.id} from ${jobSearchTerms} where ${jobSearchTerms.skillKeys} && ${sql.param(keys)}::text[])`;
}

/**
 * A job with no `job_search_terms` row yet lists one of `raws`: a stored skill equals one ignoring
 * case and surrounding space. One uncorrelated lookup for all the requested skills (per skill and
 * correlated, it cost about 98,000 each and pushed queries over the JIT thresholds). It finds the
 * jobs without a row first, through an anti join of the two primary keys, and checks skills only
 * on those: checking every job that lists skills read 7,412 pages from disk in production
 * (2026-12-08). The CTE is left to the planner, not `materialized`: with no rows missing it already
 * starts from the anti join, and with half missing it goes back to scanning `jobs`, which is
 * faster there (31-35 ms against 43-47 ms forced, on 48,000 jobs). `skills` is guarded by `case`,
 * since Postgres does not evaluate `and` in order.
 */
export function jobListsAnySkill(raws: string[]): SQL {
  const listed = sql`case when jsonb_typeof(j.skills) = 'array' then j.skills else '[]'::jsonb end`;
  return sql`${jobs.id} in (with missing as (
      select m.id from ${jobs} m where not exists (select 1 from ${jobSearchTerms} t where t.id = m.id))
    select j.id from missing join ${jobs} j on j.id = missing.id
    where jsonb_array_length(${listed}) > 0
      and exists (select 1 from jsonb_array_elements_text(${listed}) as s(skill)
      where lower(btrim(s.skill)) in (select lower(btrim(r)) from unnest(${sql.param(raws)}::text[]) as r)))`;
}

/** The job's title, listed skills or description holds every one of `terms` (words or word pairs). */
export function jobMentionsTerms(terms: string[]): SQL {
  return sql`${jobs.id} in (select ${jobSearchTerms.id} from ${jobSearchTerms} where ${jobSearchTerms.terms} @> ${sql.param(terms)}::text[])`;
}

/**
 * The job is not expired: liveness is not `expired` and its expiry, if any, is not before `now`. Built
 * from drizzle operators so `now` binds through the column encoder (`expires_at` has no time zone).
 */
export function jobNotExpired(now: Date): SQL {
  return and(or(isNull(jobs.liveness), ne(jobs.liveness, "expired")), or(isNull(jobs.expiresAt), gte(jobs.expiresAt, now)))!;
}
