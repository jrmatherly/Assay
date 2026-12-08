import { describe, it, expect, beforeAll, afterAll, beforeEach } from "@jest/globals";
import * as postgresModule from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@ever-hust/db/schema";
import type { Database } from "@ever-hust/db";
import { runPurgeOutOfCountry, type PurgeOutOfCountryResult } from "./purge-out-of-country";

/**
 * Opt-in: the out-of-country purge against a real Postgres. Same database as the job-store test
 * (`JOBS_SYNC_IT_DATABASE_URL`, a pushed throwaway `*_it` / `*_test` one); it inserts and deletes
 * only its own rows (external ids starting `poc-`, user `poc-user`) and starts its walk after the
 * rows already there. Skipped when unset.
 */

type Sql = import("postgres").Sql;
const postgres = ((postgresModule as unknown as { default?: unknown }).default ??
  postgresModule) as unknown as (url: string, options?: Record<string, unknown>) => Sql;

const url = process.env.JOBS_SYNC_IT_DATABASE_URL;
const dbName = url ? new URL(url).pathname.replace(/^\//, "") : "";
const enabled = Boolean(url) && /(_it|_test)$/.test(dbName);
const suite = enabled ? describe : describe.skip;

const wire = (key: string, site: string, fields: Record<string, unknown>) => ({
  id: key,
  site,
  title: `Engineer ${key}`,
  description: "A long description that the walk never reads.",
  ...fields,
});

suite("runPurgeOutOfCountry against Postgres (opt-in)", () => {
  let client: Sql;
  let db: Database;
  let cursor = 0;
  const allowed = { countries: ["US"] };

  const insert = async (key: string, site: string, raw: unknown) => {
    const [row] = await client<Array<{ id: number }>>`
      INSERT INTO jobs (external_id, site, title, raw_data)
      VALUES (${`poc-${key}`}, ${site}, ${`Engineer ${key}`}, ${raw === null ? null : JSON.stringify(raw)}::jsonb)
      RETURNING id`;
    await client`INSERT INTO job_search_terms (id, terms, skill_keys) VALUES (${row!.id}, ${["engineer"]}, ${[]})`;
    return row!.id;
  };

  const present = async () =>
    (
      await client<Array<{ key: string; terms: boolean }>>`
        SELECT substr(j.external_id, 5) AS key, t.id IS NOT NULL AS terms
        FROM jobs j LEFT JOIN job_search_terms t ON t.id = j.id
        WHERE j.external_id LIKE 'poc-%' ORDER BY j.external_id`
    ).map((r) => `${r.key}${r.terms ? "" : " (no terms)"}`);

  const cleanUp = async () => {
    await client`DELETE FROM user_jobs WHERE user_id = 'poc-user'`;
    await client`DELETE FROM job_search_terms WHERE id IN (SELECT id FROM jobs WHERE external_id LIKE 'poc-%')`;
    await client`DELETE FROM jobs WHERE external_id LIKE 'poc-%'`;
    await client`DELETE FROM users WHERE id = 'poc-user'`;
  };

  const ids: Record<string, number> = {};

  beforeAll(() => {
    client = postgres(url!, { prepare: false, max: 2, onnotice: () => {} });
    db = drizzle(client, { schema }) as unknown as Database;
  });

  afterAll(async () => {
    await cleanUp();
    await client?.end({ timeout: 5 });
  });

  beforeEach(async () => {
    await cleanUp();
    const [row] = await client<Array<{ max: number | null }>>`SELECT max(id) AS max FROM jobs`;
    cursor = row?.max ?? 0;
    ids.de = await insert("de", "lever", wire("de", "lever", { location: { city: "Berlin", country: "Germany" } }));
    ids.ref = await insert("ref", "lever", wire("ref", "lever", { location: { city: "Paris", country: "France" } }));
    ids.us = await insert("us", "lever", wire("us", "lever", { location: { city: "Austin", state: "TX", country: "United States" } }));
    ids.usca = await insert(
      "usca",
      "himalayas",
      wire("usca", "himalayas", { location: { country: "Canada" }, locations: [{ country: "Canada" }, { country: "United States" }] }),
    );
    ids.remote = await insert("remote", "linkedin", wire("remote", "linkedin", { location: { city: "Remote" } }));
    ids.bad = await insert("bad", "lever", { location: { country: "Germany" } });
    ids.none = await insert("none", "lever", null);
    ids.excl = await insert("excl", "usajobs", wire("excl", "usajobs", { location: { country: "Germany" } }));
    ids.gb = await insert("gb", "greenhouse", wire("gb", "greenhouse", { countryCode: "GB" }));
    // Before Trommel 0.9.0 Himalayas sent only the first allowed country: always kept.
    ids.hima = await insert("hima", "himalayas", wire("hima", "himalayas", { location: { country: "Canada" } }));
    // Before Trommel 0.9.0 the shared parser kept only the first country of "Canada or US".
    ids.orus = await insert("orus", "lever", wire("orus", "lever", { location: { text: "Canada or US", country: "Canada" } }));
    await client`INSERT INTO users (id, email, name) VALUES ('poc-user', 'poc-user@example.test', 'POC')`;
    await client`INSERT INTO user_jobs (user_id, job_id, status) VALUES ('poc-user', ${ids.ref!}, 'favorited')`;
  });

  const ALL = ["bad", "de", "excl", "gb", "hima", "none", "orus", "ref", "remote", "us", "usca"];
  const KEPT = ["bad", "excl", "hima", "none", "orus", "ref", "remote", "us", "usca"];

  it("counts per site in dry-run and writes nothing", async () => {
    const result = await runPurgeOutOfCountry({ ...allowed, cursor, excludeSites: ["usajobs"], database: db });
    expect(result).toMatchObject({ mode: "dry-run", countries: ["US"], scanned: 11, done: true, flushFailures: 0 });
    expect(result.totals).toEqual({
      wouldDelete: 2,
      deleted: 0,
      skipped: 0,
      keptReferenced: 1,
      keptNoCountry: 1,
      keptUnparsable: 2,
      keptUsMention: 1,
      excluded: 2,
      allowed: 2,
    });
    expect(result.sites.lever).toMatchObject({ wouldDelete: 1, keptReferenced: 1, keptUnparsable: 2, allowed: 1 });
    expect(result.sites.greenhouse).toMatchObject({ wouldDelete: 1 });
    expect(result.sites.usajobs).toMatchObject({ excluded: 1, wouldDelete: 0 });
    expect(result.sites.himalayas).toMatchObject({ excluded: 1, allowed: 1, wouldDelete: 0 });
    expect(result.sites.lever).toMatchObject({ keptUsMention: 1 });
    expect(result.sites.lever!.usMentionSamples).toEqual([
      { id: ids.orus, location: { text: "Canada or US", country: "Canada" }, countries: ["CA"] },
    ]);
    expect(result.sites.linkedin).toMatchObject({ keptNoCountry: 1 });
    expect(result.sites.lever!.samples).toEqual([
      { id: ids.de, location: { city: "Berlin", country: "Germany" }, countries: ["DE"] },
    ]);
    expect(await present()).toEqual(ALL);
  });

  it("deletes only unreferenced out-of-country rows and their search-term rows", async () => {
    const result = await runPurgeOutOfCountry({ ...allowed, mode: "delete", cursor, excludeSites: ["usajobs"], database: db });
    expect(result.totals).toMatchObject({ wouldDelete: 2, deleted: 2, skipped: 0, keptReferenced: 1, keptUsMention: 1, excluded: 2 });
    expect(result.flushFailures).toBe(0);
    expect(await present()).toEqual(KEPT);
    const orphans = await client`SELECT 1 FROM job_search_terms WHERE id IN (${ids.de!}, ${ids.gb!})`;
    expect(orphans).toHaveLength(0);
    const [pending] = await client<Array<{ terms: number; keys: number }>>`
      SELECT gin_clean_pending_list('job_search_terms_terms_idx')::int AS terms,
        gin_clean_pending_list('job_search_terms_skill_keys_idx')::int AS keys`;
    expect(pending).toEqual({ terms: 0, keys: 0 });
  });

  it("deletes the excluded site's rows when it is not excluded, and always keeps himalayas", async () => {
    const result = await runPurgeOutOfCountry({ ...allowed, mode: "delete", cursor, database: db });
    expect(result.totals).toMatchObject({ deleted: 3, excluded: 1 });
    expect(result.sites.himalayas).toMatchObject({ excluded: 1 });
    expect(await present()).toEqual(KEPT.filter((k) => k !== "excl"));
  });

  // The job store compares sites ignoring case and spaces, so excludeSites does too.
  it("excludes a site whatever its case or spacing in excludeSites", async () => {
    const result = await runPurgeOutOfCountry({ ...allowed, cursor, excludeSites: [" UsaJobs "], database: db });
    expect(result.totals).toMatchObject({ wouldDelete: 2, excluded: 2 });
  });

  it("deletes nothing when run again", async () => {
    await runPurgeOutOfCountry({ ...allowed, mode: "delete", cursor, excludeSites: ["usajobs"], database: db });
    const again = await runPurgeOutOfCountry({ ...allowed, mode: "delete", cursor, excludeSites: ["usajobs"], database: db });
    expect(again.totals).toMatchObject({ wouldDelete: 0, deleted: 0, keptReferenced: 1 });
    expect(await present()).toEqual(KEPT);
  });

  it("stops at its budget and resumes from the returned cursor", async () => {
    const opts = { ...allowed, mode: "delete" as const, excludeSites: ["usajobs"], database: db, batchSize: 2, budgetMs: 0 };
    let result: PurgeOutOfCountryResult = await runPurgeOutOfCountry({ ...opts, cursor });
    expect(result.done).toBe(false);
    expect(result.cursor).toBeGreaterThan(cursor);
    let deleted = result.totals.deleted;
    let calls = 1;
    while (!result.done) {
      result = await runPurgeOutOfCountry({ ...opts, cursor: result.cursor });
      deleted += result.totals.deleted;
      calls++;
    }
    expect(calls).toBeGreaterThan(2);
    expect(deleted).toBe(2);
    expect(await present()).toEqual(KEPT);
  });

  it("skips a row whose posting changed between the read and the delete", async () => {
    // A sync moves "de" to the US after the walk read it.
    let moved = false;
    const racing = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== "transaction") return Reflect.get(target, prop, receiver);
        return async (...args: unknown[]) => {
          if (!moved) {
            moved = true;
            await client`UPDATE jobs SET raw_data = ${JSON.stringify(wire("de", "lever", { location: { country: "United States" } }))}::jsonb
              WHERE id = ${ids.de!}`;
          }
          return (target.transaction as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    const result = await runPurgeOutOfCountry({ ...allowed, mode: "delete", cursor, excludeSites: ["usajobs"], database: racing });
    expect(moved).toBe(true);
    expect(result.totals).toMatchObject({ wouldDelete: 2, deleted: 1, skipped: 1 });
    expect(await present()).toEqual(["bad", "de", "excl", "hima", "none", "orus", "ref", "remote", "us", "usca"]);
  });

  it("keeps a row referenced after the read", async () => {
    let referenced = false;
    const racing = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== "transaction") return Reflect.get(target, prop, receiver);
        return async (...args: unknown[]) => {
          if (!referenced) {
            referenced = true;
            await client`INSERT INTO user_jobs (user_id, job_id, status) VALUES ('poc-user', ${ids.gb!}, 'favorited')`;
          }
          return (target.transaction as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    const result = await runPurgeOutOfCountry({ ...allowed, mode: "delete", cursor, excludeSites: ["usajobs"], database: racing });
    expect(result.totals).toMatchObject({ deleted: 1, skipped: 1 });
    expect(await present()).toContain("gb");
  });
});
