import { db, escapeIlike, evaluations, jobs, userJobs, users } from "@ever-hust/db";
import { evaluationInputColumns, evaluationInputFingerprint, remoteFit } from "@ever-hust/ai";
import { WORK_MODES, type WorkMode } from "@ever-hust/utils";
import { and, desc, eq, isNull, notExists, sql, type SQL } from "drizzle-orm";
import { isEmptyProfile, matchProfile, type MatchProfile } from "./match-profile";

/**
 * "Best for me" (spec #3): the signed-in user's jobs, ranked by their stored fit score, then how
 * well an unscored job matches their profile (`profileMatchScore`), then the posting date with
 * undated jobs last, then the id so equal jobs keep one order across requests and pages. Jobs the user hid are left out. `fitStale` says a score was taken on other inputs
 * than the user's current ones (null when unscored).
 */
export async function selectBestForMe(
  userId: string,
  opts: { limit: number; offset: number; unscoredOnly?: boolean },
) {
  const where = and(
    notExists(
      db
        .select({ one: sql`1` })
        .from(userJobs)
        .where(and(eq(userJobs.userId, userId), eq(userJobs.jobId, jobs.id), eq(userJobs.status, "hidden"))),
    ),
    opts.unscoredOnly ? isNull(evaluations.id) : undefined,
  );
  const scoredByUser = and(eq(evaluations.jobId, jobs.id), eq(evaluations.userId, userId));

  const [current] = await db
    .select({ ...evaluationInputColumns })
    .from(users)
    .where(eq(users.id, userId));
  const profile = matchProfile(current ?? { skills: null, cvParsedData: null, preferences: null, headline: null });
  const match = profileMatchScore(profile);
  const prefs = current?.preferences as { autoEvaluateBestForMe?: unknown } | null | undefined;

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
        legitimacy: jobs.legitimacy,
        legitimacyReasons: jobs.legitimacyReasons,
        fitScore: evaluations.score,
        fitBand: evaluations.band,
        fitFingerprint: sql<string | null>`${evaluations.blocks}->>'inputFingerprint'`,
        matchScore: match ? sql<number>`${match}`.mapWith(Number) : sql<number>`0`.mapWith(Number),
      })
      .from(jobs)
      .leftJoin(evaluations, scoredByUser)
      .where(where)
      .orderBy(
        sql`${evaluations.score} desc nulls last`,
        // Never a literal: Postgres reads a bare integer in ORDER BY as a column position.
        ...(match ? [sql`${match} desc`] : []),
        sql`${jobs.datePosted} desc nulls last`,
        desc(jobs.id),
      )
      .limit(opts.limit)
      .offset(opts.offset),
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
 * 0–100: title 35 (every word of one target role, else any headline word), skills 7×5, remote 10, location 10, level 5, salary 5. Null for an empty
 * profile. Arrays go in as one parameter each (`sql.param`): drizzle expands a bare JS array into
 * a parameter list.
 */
export function profileMatchScore(p: MatchProfile): SQL | null {
  const terms: SQL[] = [];
  if (p.title?.kind === "headline") {
    // plainto_tsquery tokenises any text safely (Node.js stays one lexeme); "|" makes any word count.
    const query = sql`replace(plainto_tsquery('english', ${p.title.text})::text, '&', '|')`;
    terms.push(
      sql`case when numnode(${query}::tsquery) > 0 and to_tsvector('english', ${jobs.title}) @@ ${query}::tsquery then 35 else 0 end`,
    );
  }
  if (p.title?.kind === "roles") {
    // Each role's words joined by & (all must be in the title), the roles joined by |. A stripped
    // role under two lexemes (numnode 3) is used whole: "Staff Engineer" stripped to "engineer"
    // would match a third of all jobs, and only Postgres knows "of" in "Head of Product" is a stop
    // word. Not correlated with the job, so Postgres builds it once; null (no usable role) scores 0.
    const query = sql`(select string_agg('(' || q::text || ')', ' | ')::tsquery from (
      select case when numnode(plainto_tsquery('english', r.stripped)) >= 3
        then plainto_tsquery('english', r.stripped) else plainto_tsquery('english', r.whole) end as q
      from unnest(${sql.param(p.title.roles.map((r) => r.whole))}::text[],
        ${sql.param(p.title.roles.map((r) => r.stripped))}::text[]) as r(whole, stripped)) roles
      where numnode(q) > 0)`;
    terms.push(sql`case when to_tsvector('english', ${jobs.title}) @@ ${query} then 35 else 0 end`);
  }
  if (p.skills.length > 0) {
    terms.push(sql`least(7, (select count(*) from jsonb_array_elements_text(
      case when jsonb_typeof(${jobs.skills}) = 'array' then ${jobs.skills} else '[]'::jsonb end) s
      where lower(s) = any(${sql.param(p.skills)}::text[]))) * 5`);
  }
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
  if (p.locations.length > 0) {
    const patterns = p.locations.map((l) => `%${escapeIlike(l)}%`);
    terms.push(sql`case when exists (select 1 from unnest(${sql.param(patterns)}::text[]) pat
      where ${jobs.locationCity} ilike pat or ${jobs.locationState} ilike pat or ${jobs.locationCountry} ilike pat)
      then 10 else 0 end`);
  }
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
