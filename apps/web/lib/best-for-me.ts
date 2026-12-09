import { db, evaluations, jobNotExpired, jobSearchTerms, jobs, locationSearchVector, locationWords, userJobs, users } from "@ever-hust/db";
import { evaluationInputColumns, evaluationInputFingerprint, remoteFit } from "@ever-hust/ai";
import { WORK_MODES, type WorkMode } from "@ever-hust/utils";
import { and, desc, eq, isNotNull, isNull, lt, notExists, notInArray, sql, type SQL } from "drizzle-orm";
import { UNSEEN_DAYS } from "./freshness";
import { buildJobFilterConditions, type JobFilterParams } from "./job-search-filters";
import { isEmptyProfile, matchProfile, type MatchProfile, type MatchSkill } from "./match-profile";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A skill the text of more than this share of jobs (with search terms) mentions gets no text points,
 * only listed ones: a word half of all postings use (Communication, Excel) tells jobs apart no better
 * than nothing. Python, the most common technical skill, is mentioned in about 11%.
 */
export const MENTION_UBIQUITY_MAX = 0.2;

/**
 * "Best for me" (spec #3): the signed-in user's jobs, ranked first by whether a sync has seen them in
 * the last {@link UNSEEN_DAYS} days (unseen ones go last, never hidden), then by their stored fit score, then how
 * well an unscored job matches their profile (`profileMatchScore`), then the posting date with
 * undated jobs last, then the id so equal jobs keep one order across requests and pages. Hidden and
 * expired jobs are left out, and so are jobs outside the Jobs page's `filters`. `fitStale` says a
 * score was taken on other inputs than the user's current ones (null when unscored).
 */
export async function selectBestForMe(
  userId: string,
  opts: {
    limit: number;
    offset: number;
    unscoredOnly?: boolean;
    /** Only jobs this user has evaluated (the Jobs page's "Scored only"). */
    scoredOnly?: boolean;
    excludeIds?: number[];
    filters?: JobFilterParams;
  },
) {
  const now = new Date();
  const where = and(
    notExists(
      db
        .select({ one: sql`1` })
        .from(userJobs)
        .where(and(eq(userJobs.userId, userId), eq(userJobs.jobId, jobs.id), eq(userJobs.status, "hidden"))),
    ),
    jobNotExpired(now),
    opts.unscoredOnly ? isNull(evaluations.id) : undefined,
    opts.scoredOnly ? isNotNull(evaluations.id) : undefined,
    opts.excludeIds?.length ? notInArray(jobs.id, opts.excludeIds) : undefined,
    ...buildJobFilterConditions(opts.filters ?? {}, now),
  );
  const scoredByUser = and(eq(evaluations.jobId, jobs.id), eq(evaluations.userId, userId));

  const [current] = await db
    .select({ ...evaluationInputColumns })
    .from(users)
    .where(eq(users.id, userId));
  const profile = matchProfile(current ?? { skills: null, cvParsedData: null, preferences: null, headline: null });
  const skillPoints = profile.skills.length > 0 ? skillPointsTable(profile.skills) : null;
  const titleHits = titleHitsTable(profile);
  const locationHits = locationHitsTable(profile);
  const match = profileMatchScore(
    profile,
    skillPoints ? sql`coalesce(skill_points.points, 0)` : null,
    titleHits ? sql`coalesce(title_hit.points, 0)` : null,
    locationHits ? sql`coalesce(loc_hit.points, 0)` : null,
  );
  const prefs = current?.preferences as { autoEvaluateBestForMe?: unknown } | null | undefined;

  // Rank ids first and read the full rows only for the page: sorting 48,000 wide rows (description
  // included) cost about 15 ms of 137. One statement, so the page and its scores share a snapshot
  // while auto-evaluation writes in the background.
  let scoring = db
    .select({
      id: jobs.id,
      datePosted: jobs.datePosted,
      // lt() binds the cutoff through the column encoder (`updated_at` has no time zone).
      unseen: sql<boolean>`${lt(jobs.updatedAt, new Date(now.getTime() - UNSEEN_DAYS * DAY_MS))}`.as("unseen"),
      fitScore: sql<number | null>`${evaluations.score}`.as("fit_score"),
      fitBand: sql<string | null>`${evaluations.band}`.as("fit_band"),
      fitFingerprint: sql<string | null>`${evaluations.blocks}->>'inputFingerprint'`.as("fit_fingerprint"),
      matchScore: sql<number>`${match ?? sql`0`}`.as("match_score"),
    })
    .from(jobs)
    .leftJoin(evaluations, scoredByUser)
    .$dynamic();
  if (skillPoints) scoring = scoring.leftJoin(skillPoints, sql`skill_points.id = ${jobs.id}`);
  if (titleHits) scoring = scoring.leftJoin(titleHits, sql`title_hit.id = ${jobs.id}`);
  if (locationHits) scoring = scoring.leftJoin(locationHits, sql`loc_hit.id = ${jobs.id}`);
  const page = scoring
    .where(where)
    .orderBy(
      // The output names, so Postgres computes the match once (repeated, its parameters renumber
      // and it is a second expression). Never a bare number: that is a column position.
      sql`unseen`,
      sql`fit_score desc nulls last`,
      ...(match ? [sql`match_score desc`] : []),
      sql`${jobs.datePosted} desc nulls last`,
      desc(jobs.id),
    )
    .limit(opts.limit)
    .offset(opts.offset)
    .as("r");

  const [rows, [counted]] = await Promise.all([
    db
      .select({
        id: jobs.id,
        externalId: jobs.externalId,
        title: jobs.title,
        companyName: jobs.companyName,
        companyLogo: jobs.companyLogo,
        companyUrl: jobs.companyUrl,
        jobUrl: jobs.jobUrl,
        applyUrl: jobs.applyUrl,
        locationCity: jobs.locationCity,
        locationState: jobs.locationState,
        locationCountry: jobs.locationCountry,
        isRemote: jobs.isRemote,
        workMode: jobs.workMode,
        jobType: jobs.jobType,
        salaryMin: jobs.salaryMin,
        salaryMax: jobs.salaryMax,
        salaryCurrency: jobs.salaryCurrency,
        salaryInterval: jobs.salaryInterval,
        description: jobs.description,
        skills: jobs.skills,
        site: jobs.site,
        datePosted: jobs.datePosted,
        expiresAt: jobs.expiresAt,
        jobLevel: jobs.jobLevel,
        companyIndustry: jobs.companyIndustry,
        latitude: jobs.latitude,
        longitude: jobs.longitude,
        liveness: jobs.liveness,
        updatedAt: jobs.updatedAt,
        legitimacy: jobs.legitimacy,
        legitimacyReasons: jobs.legitimacyReasons,
        fitScore: page.fitScore,
        fitBand: page.fitBand,
        fitFingerprint: page.fitFingerprint,
        matchScore: sql<number>`${page.matchScore}`.mapWith(Number),
      })
      .from(page)
      .innerJoin(jobs, eq(jobs.id, page.id))
      .orderBy(
        page.unseen,
        sql`${page.fitScore} desc nulls last`,
        sql`${page.matchScore} desc`,
        sql`${page.datePosted} desc nulls last`,
        desc(page.id),
      ),
    db
      .select({ count: sql<number>`count(*)` })
      .from(jobs)
      .leftJoin(evaluations, scoredByUser)
      .where(where),
  ]);

  return {
    rows: withFitStale(rows, current ? evaluationInputFingerprint(current) : null),
    total: Number(counted?.count ?? 0),
    profileEmpty: isEmptyProfile(profile),
    autoEvaluate: prefs?.autoEvaluateBestForMe === true,
  };
}

/** Best for me's remote points (of 10), from the evaluation's 1–5 remote score. */
export function remotePoints(pref: NonNullable<MatchProfile["remote"]>, mode: WorkMode): number {
  return Math.round(((remoteFit(pref, mode) - 1) / 4) * 10);
}

/**
 * `skill_points(id, points)`: 5 points per user skill a job lists or mentions, at most 7 skills.
 * A listed skill is a key in `job_search_terms.skill_keys`, or, for a job with no side row yet, a
 * stored skill equal to a typed alias; those jobs are found first (`missing`, as in `jobListsAnySkill`). A mention is every text term of an alias in
 * `job_search_terms.terms`, unless the skill is mentioned by more than {@link MENTION_UBIQUITY_MAX}
 * of jobs. Each lookup starts from the user's skills, so the GIN indexes do the work. Postgres
 * rejects ragged 2-D arrays, so an alias's terms travel as one string joined by "|", which no term
 * contains; skills are parallel arrays of values and skill indexes.
 */
export function skillPointsTable(skills: MatchSkill[]): SQL {
  const flat = (pick: (s: MatchSkill) => string[]) => {
    const values: string[] = [];
    const skill: number[] = [];
    skills.forEach((s, i) => {
      for (const v of pick(s)) {
        values.push(v);
        skill.push(i);
      }
    });
    return [sql.param(values), sql.param(skill)] as const;
  };
  const [textTerms, textSkill] = flat((s) => s.textTerms.map((t) => t.join("|")));
  const [keys, keySkill] = flat((s) => s.keys);
  const [raws, rawSkill] = flat((s) => s.raws);
  return sql`(with missing as (
      select m.id from ${jobs} m where not exists (select 1 from ${jobSearchTerms} t where t.id = m.id)
    ), text_hits as (
      select t.id, a.skill from unnest(${textTerms}::text[], ${textSkill}::int[]) as a(words, skill)
      join ${jobSearchTerms} t on t.terms @> string_to_array(a.words, '|')
    ), common as (
      -- A skill's rows are never fewer than its jobs, so counting rows first is exact, and the
      -- distinct count runs only for skills past that (none on production, 2026-12-08: ~56 ms saved).
      select skill from text_hits where skill in (
        select skill from text_hits group by skill
        having count(*) > ${MENTION_UBIQUITY_MAX}::numeric * (select count(*) from ${jobSearchTerms}))
      group by skill having count(distinct id) > ${MENTION_UBIQUITY_MAX}::numeric * (select count(*) from ${jobSearchTerms})
    ), listed_hits as (
      select t.id, k.skill from unnest(${keys}::text[], ${keySkill}::int[]) as k(key, skill)
      join ${jobSearchTerms} t on t.skill_keys @> array[k.key]
      union all
      select j.id, r.skill from missing join ${jobs} j on j.id = missing.id
      cross join lateral (
        select distinct r.skill from jsonb_array_elements_text(
          case when jsonb_typeof(j.skills) = 'array' then j.skills else '[]'::jsonb end) as s(value)
        join unnest(${raws}::text[], ${rawSkill}::int[]) as r(raw, skill) on lower(btrim(s.value)) = r.raw
      ) r
      where jsonb_array_length(case when jsonb_typeof(j.skills) = 'array' then j.skills else '[]'::jsonb end) > 0
    )
    select id, least(7, count(*)) * 5 as points from (
      select id, skill from listed_hits
      union
      select id, skill from text_hits where skill not in (select skill from common)
    ) hits
    group by id) skill_points`;
}

/**
 * 0–100: title 35 (`titlePoints`, from {@link titleHitsTable}), skills 7×5 (`skillPoints`, from
 * {@link skillPointsTable}), remote 10, location 10 (`locationPoints`, from {@link locationHitsTable}),
 * level 5, salary 5. Null for an empty profile. Arrays go in as one parameter each (`sql.param`):
 * drizzle expands a bare JS array into a parameter list.
 */
export function profileMatchScore(
  p: MatchProfile,
  skillPoints: SQL | null,
  titlePoints: SQL | null,
  locationPoints: SQL | null,
): SQL | null {
  const terms: SQL[] = [];
  if (titlePoints) terms.push(titlePoints);
  if (skillPoints) terms.push(skillPoints);
  if (p.remote) {
    const pref = p.remote;
    // workModeOf in SQL: a row the backfill has not reached reads is_remote, whose false proves nothing.
    const mode = sql`coalesce(${jobs.workMode}, case when ${jobs.isRemote} then 'remote' else 'unknown' end)`;
    const known = WORK_MODES.filter((m) => m !== "unknown");
    terms.push(sql`case ${mode} ${sql.join(
      known.map((m) => sql`when ${m} then ${sql.raw(String(remotePoints(pref, m)))}`),
      sql` `,
    )} else ${sql.raw(String(remotePoints(pref, "unknown")))} end`);
  }
  if (locationPoints) terms.push(locationPoints);
  if (p.levels.length > 0) {
    terms.push(sql`case when lower(${jobs.jobLevel}) = any(${sql.param(p.levels)}::text[]) then 5 else 0 end`);
  }
  if (p.salaryMinAnnual !== null) {
    // The same intervals as annualise() in packages/ai/src/tools/salary-helpers.ts.
    const annual = sql`coalesce(${jobs.salaryMax}, ${jobs.salaryMin})::numeric * case lower(${jobs.salaryInterval})
      when 'hourly' then 2080 when 'daily' then 260 when 'weekly' then 52 when 'biweekly' then 26
      when 'monthly' then 12 else 1 end`;
    const sameCurrency = p.salaryCurrency
      ? sql`upper(${jobs.salaryCurrency}) = ${p.salaryCurrency}`
      : sql`true`;
    terms.push(sql`case when ${sameCurrency} and ${annual} >= ${p.salaryMinAnnual} then 5 else 0 end`);
  }
  return terms.length > 0 ? sql`(${sql.join(terms, sql` + `)})::int` : null;
}

/**
 * `title_hit(id, points)`: 35 for a job whose title holds every word of one target role, else, with
 * no target roles, 35 × the share of the headline's words the title holds. Null when the profile
 * has neither. Read through `jobs_title_search_idx`, whose expression this repeats exactly: parsing
 * every job's title per row cost about 70 ms of 206 on 48,000 jobs. A left join, not `id in (…)`: a
 * hashed `in` turns into a rescan per job once the matches outgrow `work_mem`, where a hash join
 * spills to disk.
 */
export function titleHitsTable(p: MatchProfile): SQL | null {
  if (p.title?.kind === "headline") {
    // One index probe per headline lexeme. The lexemes are already stemmed, so each is quoted and
    // read with 'simple' to stop a second stemming. A stop-word headline has no lexemes, so no rows.
    return sql`(with lexemes as (
        select distinct unnest(tsvector_to_array(to_tsvector('english', ${p.title.text}))) as lexeme
      )
      select ${jobs.id} as id, round(35 * count(*)::numeric / (select count(*) from lexemes))::int as points
      from lexemes join ${jobs} on to_tsvector('english', ${jobs.title}) @@ to_tsquery('simple', quote_literal(lexemes.lexeme))
      group by ${jobs.id}) title_hit`;
  }
  if (p.title?.kind !== "roles") return null;
  // Each role's words joined by & (all must be in the title), the roles joined by |. A stripped
  // role under two lexemes (numnode 3) is used whole: "Staff Engineer" stripped to "engineer"
  // would match a third of all jobs, and only Postgres knows "of" in "Head of Product" is a stop
  // word. Null (no usable role) matches nothing.
  const query = sql`(select string_agg('(' || q::text || ')', ' | ')::tsquery from (
    select case when numnode(plainto_tsquery('english', r.stripped)) >= 3
      then plainto_tsquery('english', r.stripped) else plainto_tsquery('english', r.whole) end as q
    from unnest(${sql.param(p.title.roles.map((r) => r.whole))}::text[],
      ${sql.param(p.title.roles.map((r) => r.stripped))}::text[]) as r(whole, stripped)) roles
    where numnode(q) > 0)`;
  return sql`(select ${jobs.id} as id, 35 as points from ${jobs} where to_tsvector('english', ${jobs.title}) @@ ${query}) title_hit`;
}

/**
 * `loc_hit(id, points)`: 10 for a job whose city, state and country hold one preferred location part
 * as a phrase, read through `jobs_location_search_idx` (`locationSearchVector`): the regex it replaces
 * cost about 120 ms per request on production's primary (2026-12-08). A part's words may be split by
 * any punctuation and may run across the three fields ("Atlanta GA" matches Atlanta, GA, US). A part
 * with no letter or digit is never sent. Null when no part is left.
 */
export function locationHitsTable(p: MatchProfile): SQL | null {
  const parts = p.locations.filter((l) => /[\p{L}\p{N}]/u.test(l));
  if (parts.length === 0) return null;
  const query = sql`(select string_agg('(' || q::text || ')', ' | ')::tsquery from (
    select phraseto_tsquery('simple', ${locationWords(sql`part`)}) as q
    from unnest(${sql.param(parts)}::text[]) as part) parts
    where numnode(q) > 0)`;
  const vector = locationSearchVector(jobs.locationCity, jobs.locationState, jobs.locationCountry);
  return sql`(select ${jobs.id} as id, 10 as points from ${jobs} where ${vector} @@ ${query}) loc_hit`;
}

/** A fingerprint missing from the row (saved before fingerprints) counts as stale. */
export function withFitStale<T extends { fitScore: number | null; fitFingerprint: string | null }>(
  rows: T[],
  currentFingerprint: string | null,
): (Omit<T, "fitFingerprint"> & { fitStale: boolean | null })[] {
  return rows.map(({ fitFingerprint, ...job }) => ({
    ...job,
    fitStale: job.fitScore === null || !currentFingerprint ? null : fitFingerprint !== currentFingerprint,
  }));
}
