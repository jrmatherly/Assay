import { and, asc, gt, isNotNull, or, sql } from "drizzle-orm";
import { db as defaultDb, jobs, type Database } from "@ever-hust/db";
import { locateAddress, type GazetteerPoint } from "../ingest/gazetteer";
import { geocodeAddress, locationKey } from "../ingest/geocoder";
import { flushSearchTermsPendingFor } from "../ingest/job-store";
import { deadlineFrom } from "./errors";

export const BACKFILL_COORDINATES_BATCH_SIZE = 1_000;

export interface BackfillCoordinatesResult {
  /** Rows given the gazetteer's coordinates (they had none, or other ones). */
  updated: number;
  /** Rows whose location the gazetteer cannot place, cleared to no coordinates. */
  cleared: number;
  /** Batches whose pending-list flush failed; the rows they wrote stay. */
  flushFailures: number;
  /** The last job id read; send it back as `cursor` to continue. */
  cursor: number;
  /** True once the walk reached the last job. */
  done: boolean;
}

/**
 * Re-geocodes every job that has a location from the bundled GeoNames gazetteer (behind
 * `POST /api/cron/backfill-coordinates`, run after the deploy that drops Google): matched rows get
 * the gazetteer's coordinates and unmatched rows get none, so no coordinates from Google's
 * Geocoding API stay in `jobs` (its terms allow keeping them for 30 days only). Walks `jobs.id >
 * cursor` in id order until its budget; send back `cursor` until `done`. Writes only rows whose
 * coordinates change, and never `updated_at` (the last-seen marker cleanup and the stale-source
 * check read). Skips a row whose location a sync changed between the read and the write. Running
 * it again writes nothing. Changing `latitude`/`longitude` (indexed by `jobs_lat_lng_idx`) makes
 * every write a non-HOT update, which adds to the GIN pending lists of `jobs_title_search_idx` and
 * `jobs_location_search_idx`, so each batch that wrote rows flushes them ({@link flushSearchTermsPendingFor}).
 */
export async function runBackfillCoordinates(
  opts: { cursor?: number; batchSize?: number; budgetMs?: number; database?: Database } = {},
): Promise<BackfillCoordinatesResult> {
  const { batchSize = BACKFILL_COORDINATES_BATCH_SIZE, budgetMs, database = defaultDb } = opts;
  const deadline = deadlineFrom(Date.now(), budgetMs);
  const located = new Map<string, GazetteerPoint | null>();
  let cursor = opts.cursor ?? 0;
  let updated = 0;
  let cleared = 0;
  let flushFailures = 0;

  for (;;) {
    const rows = await database
      .select({
        id: jobs.id,
        city: jobs.locationCity,
        state: jobs.locationState,
        country: jobs.locationCountry,
      })
      .from(jobs)
      .where(
        and(
          gt(jobs.id, cursor),
          or(isNotNull(jobs.locationCity), isNotNull(jobs.locationState), isNotNull(jobs.locationCountry)),
        ),
      )
      .orderBy(asc(jobs.id))
      .limit(batchSize);
    if (rows.length === 0) return { updated, cleared, flushFailures, cursor, done: true };
    cursor = rows[rows.length - 1]!.id;

    const values = rows.map((r) => {
      const key = locationKey(r);
      if (key !== null && !located.has(key)) located.set(key, locateAddress(geocodeAddress(r)));
      const point = key === null ? null : located.get(key)!;
      return sql`(${r.id}::integer, ${r.city}::text, ${r.state}::text, ${r.country}::text, ${point?.latitude ?? null}::numeric, ${point?.longitude ?? null}::numeric)`;
    });
    const written = (await database.execute(sql`
      UPDATE jobs SET latitude = v.lat, longitude = v.lng
      FROM (VALUES ${sql.join(values, sql`, `)}) AS v(id, city, state, country, lat, lng)
      WHERE jobs.id = v.id
        AND jobs.location_city IS NOT DISTINCT FROM v.city
        AND jobs.location_state IS NOT DISTINCT FROM v.state
        AND jobs.location_country IS NOT DISTINCT FROM v.country
        AND (jobs.latitude IS DISTINCT FROM v.lat OR jobs.longitude IS DISTINCT FROM v.lng)
      RETURNING v.lat IS NULL AS cleared`)) as unknown as Array<{ cleared: boolean }>;
    for (const w of written) {
      if (w.cleared) cleared++;
      else updated++;
    }
    if (written.length > 0) {
      try {
        await flushSearchTermsPendingFor(database);
      } catch (err) {
        flushFailures++;
        console.error("[backfill-coordinates] flushing the search indexes' pending lists failed:", err);
      }
    }

    if (rows.length < batchSize) return { updated, cleared, flushFailures, cursor, done: true };
    if (Date.now() >= deadline) return { updated, cleared, flushFailures, cursor, done: false };
  }
}
