import { db, evaluations, jobs, userJobs, users } from "@ever-hust/db";
import { evaluationInputColumns, evaluationInputFingerprint } from "@ever-hust/ai";
import { and, desc, eq, isNull, notExists, sql } from "drizzle-orm";

/**
 * "Best for me" (spec #3): the signed-in user's jobs, ranked by their stored fit score, then the
 * posting date with undated jobs last, then the id so equal jobs keep one order across requests
 * and pages. Jobs the user hid are left out. `fitStale` says a score was taken on other inputs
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

  const [rows, [counted], [current]] = await Promise.all([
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
      })
      .from(jobs)
      .leftJoin(evaluations, scoredByUser)
      .where(where)
      .orderBy(sql`${evaluations.score} desc nulls last`, sql`${jobs.datePosted} desc nulls last`, desc(jobs.id))
      .limit(opts.limit)
      .offset(opts.offset),
    db
      .select({ count: sql<number>`count(*)` })
      .from(jobs)
      .leftJoin(evaluations, scoredByUser)
      .where(where),
    db.select(evaluationInputColumns).from(users).where(eq(users.id, userId)),
  ]);

  return {
    rows: withFitStale(rows, current ? evaluationInputFingerprint(current) : null),
    total: Number(counted?.count ?? 0),
  };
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
