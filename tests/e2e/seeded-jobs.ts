import { db, jobs } from "@ever-hust/db";
import { asc, like } from "drizzle-orm";

/**
 * The first four jobs `pnpm db:seed` wrote (external ids `<site>-seed-<n>`), ordered by id.
 * Their ids are 1-4 only on an empty database, so specs look them up instead of assuming them.
 * Each has one owner: [0] favorited, [1] evaluated, [2] hidden, [3] applied.
 */
export async function seededJobIds(): Promise<number[]> {
  const rows = await db
    .select({ id: jobs.id })
    .from(jobs)
    .where(like(jobs.externalId, "%-seed-%"))
    .orderBy(asc(jobs.id))
    .limit(4);
  if (rows.length < 4) {
    throw new Error(`Expected 4 seeded jobs, found ${rows.length}. Run pnpm db:seed.`);
  }
  return rows.map((r) => r.id);
}
