import { describe, it, expect, beforeAll, afterAll, beforeEach } from "@jest/globals";
import * as postgresModule from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@ever-hust/db/schema";
import type { Database } from "@ever-hust/db";
import { runBackfillCoordinates } from "./backfill-coordinates";

/**
 * Opt-in: the coordinate backfill against a real Postgres. Same database as the job-store test
 * (`JOBS_SYNC_IT_DATABASE_URL`, a pushed throwaway `*_it` / `*_test` one); it inserts and deletes
 * only its own rows (external ids starting `bco-`) and starts its walk after the rows already
 * there. Skipped when unset.
 */

type Sql = import("postgres").Sql;
const postgres = ((postgresModule as unknown as { default?: unknown }).default ??
  postgresModule) as unknown as (url: string, options?: Record<string, unknown>) => Sql;

const url = process.env.JOBS_SYNC_IT_DATABASE_URL;
const dbName = url ? new URL(url).pathname.replace(/^\//, "") : "";
const enabled = Boolean(url) && /(_it|_test)$/.test(dbName);
const suite = enabled ? describe : describe.skip;

const SEEN = "2026-10-01T00:00:00.000Z";

suite("runBackfillCoordinates against Postgres (opt-in)", () => {
  let client: Sql;
  let db: Database;
  let cursor = 0;

  const insert = (
    id: string,
    loc: { city?: string; state?: string; country?: string },
    coords: [string, string] | null,
  ) =>
    client`
      INSERT INTO jobs (external_id, site, title, location_city, location_state, location_country, latitude, longitude, updated_at)
      VALUES (${`bco-${id}`}, 'greenhouse', ${`Engineer ${id}`}, ${loc.city ?? null}, ${loc.state ?? null},
        ${loc.country ?? null}, ${coords?.[0] ?? null}, ${coords?.[1] ?? null}, ${SEEN})`;

  const stored = async () =>
    Object.fromEntries(
      (
        await client<Array<{ external_id: string; latitude: string | null; longitude: string | null; untouched: boolean }>>`
          SELECT external_id, latitude, longitude, updated_at = ${SEEN} AS untouched
          FROM jobs WHERE external_id LIKE 'bco-%'`
      ).map((r) => [r.external_id.slice(4), r]),
    );

  beforeAll(() => {
    client = postgres(url!, { prepare: false, max: 2, onnotice: () => {} });
    db = drizzle(client, { schema }) as unknown as Database;
  });

  afterAll(async () => {
    await client`DELETE FROM jobs WHERE external_id LIKE 'bco-%'`;
    await client?.end({ timeout: 5 });
  });

  beforeEach(async () => {
    await client`DELETE FROM jobs WHERE external_id LIKE 'bco-%'`;
    const [row] = await client<Array<{ max: number | null }>>`SELECT max(id) AS max FROM jobs`;
    cursor = row?.max ?? 0;
    await insert("google", { city: "Austin", state: "TX", country: "United States" }, ["30.2711286", "-97.7436995"]);
    await insert("unmatched", { city: "Remote" }, ["40.0", "-100.0"]);
    await insert("missing", { city: "Berlin", country: "Germany" }, null);
    await insert("none", { city: "Anywhere" }, null);
    await insert("country", { country: "Netherlands" }, ["52.1", "5.2"]);
  });

  it("overwrites coordinates with the gazetteer's, clears unmatched rows, and never touches updated_at", async () => {
    const result = await runBackfillCoordinates({ cursor, database: db });
    expect(result).toMatchObject({ updated: 3, cleared: 1, done: true });
    const rows = await stored();
    expect(Number(rows.google!.latitude)).toBeCloseTo(30.26715, 4);
    expect(Number(rows.google!.longitude)).toBeCloseTo(-97.74306, 4);
    expect(rows.unmatched).toMatchObject({ latitude: null, longitude: null });
    expect(Number(rows.missing!.latitude)).toBeCloseTo(52.52437, 4);
    expect(rows.none).toMatchObject({ latitude: null, longitude: null });
    expect(Number(rows.country!.latitude)).toBeGreaterThan(50.7);
    expect(Number(rows.country!.latitude)).toBeLessThan(53.6);
    for (const r of Object.values(rows)) expect(r.untouched).toBe(true);
  });

  // A non-HOT update inserts into every index on jobs, so a backfill over every row would grow the
  // title and location indexes' pending lists as the 2026-12-07 incident did.
  it("leaves the jobs search indexes' GIN pending lists empty after a run that wrote rows", async () => {
    const result = await runBackfillCoordinates({ cursor, database: db });
    expect(result.updated + result.cleared).toBeGreaterThan(0);
    const [pending] = await client<Array<{ title: number; location: number }>>`
      SELECT gin_clean_pending_list('jobs_title_search_idx')::int AS title,
        gin_clean_pending_list('jobs_location_search_idx')::int AS location`;
    expect(pending).toEqual({ title: 0, location: 0 });
    expect(result.flushFailures).toBe(0);
  });

  it("does not give a row whose location changed after the read its old location's point", async () => {
    // Moves "missing" (Berlin) to an unplaceable location between the backfill's read and its UPDATE.
    let moved = false;
    const racing = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== "execute") return Reflect.get(target, prop, receiver);
        return async (...args: unknown[]) => {
          if (!moved) {
            moved = true;
            await client`UPDATE jobs SET location_city = 'Nowhere Special', location_country = NULL WHERE external_id = 'bco-missing'`;
          }
          return (target.execute as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    const result = await runBackfillCoordinates({ cursor, database: racing });
    expect(moved).toBe(true);
    expect(result).toMatchObject({ updated: 2, cleared: 1, done: true });
    const rows = await stored();
    expect(rows.missing).toMatchObject({ latitude: null, longitude: null });
    expect(Number(rows.google!.latitude)).toBeCloseTo(30.26715, 4);
  });

  it("writes nothing on a second run", async () => {
    await runBackfillCoordinates({ cursor, database: db });
    expect(await runBackfillCoordinates({ cursor, database: db })).toMatchObject({ updated: 0, cleared: 0, done: true });
  });

  it("stops at its budget and returns the cursor to continue from", async () => {
    const first = await runBackfillCoordinates({ cursor, database: db, batchSize: 2, budgetMs: 0 });
    expect(first.done).toBe(false);
    expect(first.cursor).toBeGreaterThan(cursor);
    let next = first;
    while (!next.done) next = await runBackfillCoordinates({ cursor: next.cursor, database: db, batchSize: 2, budgetMs: 0 });
    const rows = await stored();
    expect(rows.unmatched).toMatchObject({ latitude: null, longitude: null });
    expect(Number(rows.google!.latitude)).toBeCloseTo(30.26715, 4);
  });
});
