import { describe, it, expect, beforeAll, afterAll, beforeEach } from "@jest/globals";
import * as postgresModule from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@ever-hust/db/schema";
import type { Database } from "@ever-hust/db";
import { createDrizzleJobStore } from "../ingest/job-store";
import { runFillSearchTerms } from "./fill-search-terms";

/**
 * Opt-in: the search-terms fill against a real Postgres. Same database as the job-store test
 * (`JOBS_SYNC_IT_DATABASE_URL`, a pushed throwaway `*_it` / `*_test` one); it truncates
 * `job_search_terms` and inserts and deletes only its own jobs (external ids starting `fst-`).
 * Skipped when unset.
 */

type Sql = import("postgres").Sql;
const postgres = ((postgresModule as unknown as { default?: unknown }).default ??
  postgresModule) as unknown as (url: string, options?: Record<string, unknown>) => Sql;

const url = process.env.JOBS_SYNC_IT_DATABASE_URL;
const dbName = url ? new URL(url).pathname.replace(/^\//, "") : "";
const enabled = Boolean(url) && /(_it|_test)$/.test(dbName);
const suite = enabled ? describe : describe.skip;

suite("runFillSearchTerms against Postgres (opt-in)", () => {
  let client: Sql;
  let db: Database;

  const insert = async (id: string, row: { skills?: unknown; description?: string }) =>
    (
      await client<Array<{ id: number }>>`
        INSERT INTO jobs (external_id, site, title, description, skills, updated_at)
        VALUES (${`fst-${id}`}, 'greenhouse', ${`Engineer ${id}`}, ${row.description ?? null},
          ${row.skills === undefined ? null : JSON.stringify(row.skills)}::jsonb, now())
        RETURNING id`
    )[0]!.id;

  const sideRow = async (id: number) =>
    (await client<Array<{ terms: string[]; skill_keys: string[] }>>`
      SELECT terms, skill_keys FROM job_search_terms WHERE id = ${id}`)[0];

  beforeAll(() => {
    client = postgres(url!, { prepare: false, max: 2, onnotice: () => {} });
    db = drizzle(client, { schema }) as unknown as Database;
  });

  afterAll(async () => {
    await client`DELETE FROM jobs WHERE external_id LIKE 'fst-%'`;
    await client`TRUNCATE job_search_terms`;
    await client?.end({ timeout: 5 });
  });

  beforeEach(async () => {
    // Jobs other tests left behind would count; give them rows the fill skips.
    await client`DELETE FROM jobs WHERE external_id LIKE 'fst-%'`;
    await client`TRUNCATE job_search_terms`;
    await client`INSERT INTO job_search_terms (id, terms, skill_keys) SELECT id, '{}', '{}' FROM jobs`;
  });

  it("fills every job without a row with what the sync would write, and prunes rows whose job is gone", async () => {
    const a = await insert("a", { skills: ["Python", "node-js"], description: "<li>Kubernetes</li> and Terraform" });
    const b = await insert("b", { skills: "not a list", description: "Strong C# skills" });
    const gone = await insert("gone", {});
    await client`INSERT INTO job_search_terms (id, terms, skill_keys) VALUES (${gone}, '{x}', '{}')`;
    await client`DELETE FROM jobs WHERE id = ${gone}`;

    expect(await runFillSearchTerms({ database: db })).toEqual({ written: 2, pruned: 1, remaining: 0 });
    expect(await sideRow(gone)).toBeUndefined();
    const filledA = await sideRow(a);
    expect(filledA?.skill_keys).toEqual(["python", "node js"]);
    expect(await sideRow(b)).toMatchObject({ skill_keys: [] });

    // The sync's own write gives the same arrays.
    await client`DELETE FROM job_search_terms WHERE id = ${a}`;
    await createDrizzleJobStore(db).writeSearchTerms([a]);
    expect(await sideRow(a)).toEqual(filledA);
  });

  it("is idempotent, and never overwrites a row the sync wrote", async () => {
    const a = await insert("a", { skills: ["Python"] });
    await client`INSERT INTO job_search_terms (id, terms, skill_keys) VALUES (${a}, '{newer}', '{newer}')`;
    await insert("b", {});
    expect(await runFillSearchTerms({ database: db })).toEqual({ written: 1, pruned: 0, remaining: 0 });
    expect(await runFillSearchTerms({ database: db })).toEqual({ written: 0, pruned: 0, remaining: 0 });
    expect(await sideRow(a)).toEqual({ terms: ["newer"], skill_keys: ["newer"] });
  });

  it("stops at its budget and reports what is left", async () => {
    await insert("a", {});
    await insert("b", {});
    const result = await runFillSearchTerms({ database: db, batchSize: 1, budgetMs: 0 });
    expect(result.written).toBe(1);
    expect(result.remaining).toBeGreaterThan(0);
  });
});
