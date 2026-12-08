import { describe, it, expect, beforeAll, afterAll, beforeEach } from "@jest/globals";
import * as postgresModule from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@ever-hust/db/schema";
import { and, like, or, sql, type SQL } from "drizzle-orm";
import { jobListsAnySkill, jobListsAnySkillKey, jobMentionsTerms, jobs, type Database } from "@ever-hust/db";
import { normalizeSkill, skillAliases, textTermsOf } from "@ever-hust/utils";
import { skillsCondition } from "@ever-hust/ai/tools/search-jobs";
import { createDrizzleJobStore } from "../ingest/job-store";
import { runFillSearchTerms } from "./fill-search-terms";
import { alertSkillsCondition } from "./job-alerts";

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

    expect(await runFillSearchTerms({ database: db })).toEqual({ written: 2, pruned: 1, remaining: 0, flushFailures: 0 });
    expect(await sideRow(gone)).toBeUndefined();
    const filledA = await sideRow(a);
    expect(filledA?.skill_keys).toEqual(["python", "node js"]);
    expect(await sideRow(b)).toMatchObject({ skill_keys: [] });

    // The sync's own write gives the same arrays.
    await client`DELETE FROM job_search_terms WHERE id = ${a}`;
    await createDrizzleJobStore(db).writeSearchTerms([a]);
    expect(await sideRow(a)).toEqual(filledA);
  });

  it("leaves the side table's GIN pending lists empty", async () => {
    await insert("a", { skills: ["Python"], description: "Kubernetes" });
    await runFillSearchTerms({ database: db });
    const [pending] = await client<Array<{ terms: number; skills: number }>>`
      SELECT gin_clean_pending_list('job_search_terms_terms_idx')::int AS terms,
        gin_clean_pending_list('job_search_terms_skill_keys_idx')::int AS skills`;
    expect(pending).toEqual({ terms: 0, skills: 0 });
  });

  it("is idempotent, and never overwrites a row the sync wrote", async () => {
    const a = await insert("a", { skills: ["Python"] });
    await client`INSERT INTO job_search_terms (id, terms, skill_keys) VALUES (${a}, '{newer}', '{newer}')`;
    await insert("b", {});
    expect(await runFillSearchTerms({ database: db })).toEqual({ written: 1, pruned: 0, remaining: 0, flushFailures: 0 });
    expect(await runFillSearchTerms({ database: db })).toEqual({ written: 0, pruned: 0, remaining: 0, flushFailures: 0 });
    expect(await sideRow(a)).toEqual({ terms: ["newer"], skill_keys: ["newer"] });
  });

  it("rewrite mode rewrites only rows whose terms changed, flushes, and a second pass writes nothing", async () => {
    // Every job, including any other test left behind, gets the rows the current tokenizer writes.
    await client`TRUNCATE job_search_terms`;
    await insert("rw-a", { skills: ["Python"] });
    const stale = await insert("rw-native", { description: "Build apps in React Native" });
    await insert("rw-c", { description: "Kubernetes" });
    await runFillSearchTerms({ database: db });
    const current = await sideRow(stale);
    await client`UPDATE job_search_terms SET terms = '{react,native,"react native"}' WHERE id = ${stale}`;

    const first = await runFillSearchTerms({ database: db, mode: "rewrite", cursor: 0, batchSize: 2 });
    expect(first).toMatchObject({ written: 1, flushFailures: 0, done: true });
    expect(await sideRow(stale)).toEqual(current);
    expect(current?.terms).not.toContain("react");
    const [pending] = await client<Array<{ terms: number }>>`
      SELECT gin_clean_pending_list('job_search_terms_terms_idx')::int AS terms`;
    expect(pending).toEqual({ terms: 0 });

    expect(await runFillSearchTerms({ database: db, mode: "rewrite", cursor: 0 })).toMatchObject({ written: 0, done: true });
  });

  it("rewrite mode resumes from the cursor it returned", async () => {
    const before = (await client<Array<{ max: number }>>`SELECT coalesce(max(id), 0)::int AS max FROM jobs`)[0]!.max;
    const a = await insert("rw-a", { description: "Kubernetes" });
    const b = await insert("rw-b", { description: "Terraform" });
    await client`DELETE FROM job_search_terms WHERE id IN (${a}, ${b})`;

    const first = await runFillSearchTerms({ database: db, mode: "rewrite", cursor: before, batchSize: 1, budgetMs: 0 });
    expect(first).toEqual({ written: 1, flushFailures: 0, cursor: a, done: false });
    expect(await sideRow(b)).toBeUndefined();
    const rest = await runFillSearchTerms({ database: db, mode: "rewrite", cursor: first.cursor, batchSize: 1 });
    expect(rest).toEqual({ written: 1, flushFailures: 0, cursor: b, done: true });
    expect(await sideRow(b)).toBeDefined();
  });

  it("stops at its budget and reports what is left", async () => {
    await insert("a", {});
    await insert("b", {});
    const result = await runFillSearchTerms({ database: db, batchSize: 1, budgetMs: 0 });
    expect(result.written).toBe(1);
    expect(result.remaining).toBeGreaterThan(0);
  });

  it("filters on real SQL: listed keys ignore case and separators, jobs without a row use their stored skills, and text matches phrases", async () => {
    const lower = await insert("lower", { skills: ["python"] });
    const dashed = await insert("dashed", { skills: ["node-js"] });
    const unfilled = await insert("unfilled", { skills: [" Python "] });
    const prose = await insert("prose", { description: "We run Vendor Risk Management reviews" });
    await insert("scattered", { description: "vendor onboarding, risk reviews, product management" });
    await runFillSearchTerms({ database: db });
    await client`DELETE FROM job_search_terms WHERE id = ${unfilled}`;

    const ids = async (where: SQL) =>
      (await db.select({ id: jobs.id }).from(jobs).where(and(like(jobs.externalId, "fst-%"), where))).map((r) => r.id).sort();
    // v1's skills= filter: listed skills only.
    const listed = (skill: string) => ids(or(jobListsAnySkillKey([normalizeSkill(skill)]), jobListsAnySkill([skill]))!);

    expect(await listed("Python")).toEqual([lower, unfilled].sort());
    expect(await listed("Node.js")).toEqual([dashed]);
    expect(await ids(jobMentionsTerms(textTermsOf("Vendor Risk Management")!))).toEqual([prose]);
    expect(await ids(jobMentionsTerms(textTermsOf("Python")!))).toEqual([lower]);
  });

  it("finds a skill's synonym listed and in text, and never a text-unsafe alias in prose", async () => {
    const listed = await insert("pg-listed", { skills: ["Postgres"] });
    const prose = await insert("pg-prose", { description: "We run Postgres in production" });
    await insert("revenue", { description: "Help us grow net revenue" });
    await runFillSearchTerms({ database: db });

    const ids = async (where: SQL) =>
      (await db.select({ id: jobs.id }).from(jobs).where(and(like(jobs.externalId, "fst-%"), where)))
        .map((r) => r.id)
        .sort((a, b) => a - b);
    expect(await ids(skillsCondition(["PostgreSQL"])!)).toEqual([listed, prose].sort((a, b) => a - b));
    expect(await ids(skillsCondition([".NET"])!)).toEqual([]);
  });

  it("an alert skill finds a job listing its synonym in any case, with or without a side row, and not one only mentioning it", async () => {
    const filled = await insert("alert-listed", { skills: ["PostgreSQL"] });
    const unfilled = await insert("alert-unfilled", { skills: [" postgresql "] });
    await insert("alert-prose", { description: "We run PostgreSQL in production" });
    await runFillSearchTerms({ database: db });
    await client`DELETE FROM job_search_terms WHERE id = ${unfilled}`;

    const matched = (await db.select({ id: jobs.id }).from(jobs)
      .where(and(like(jobs.externalId, "fst-%"), alertSkillsCondition(["postgres"])))).map((r) => r.id);
    expect(matched.sort((a, b) => a - b)).toEqual([filled, unfilled].sort((a, b) => a - b));
  });

  it("never matches or errors on a job without a side row whose skills are null, empty or not a list", async () => {
    const empty = await insert("empty", { skills: [] });
    const scalar = await insert("scalar", { skills: null });
    await client`UPDATE jobs SET skills = 'null'::jsonb WHERE id = ${scalar}`;
    const word = await insert("word", { skills: "Python" });
    const listed = await insert("listed", { skills: ["Python"] });
    await client`DELETE FROM job_search_terms WHERE id IN (${empty}, ${scalar}, ${word}, ${listed})`;

    const matched = (await db.select({ id: jobs.id }).from(jobs)
      .where(and(like(jobs.externalId, "fst-%"), jobListsAnySkill(["Python"])))).map((r) => r.id);
    expect(matched).toEqual([listed]);

    const either = (await db.select({ id: jobs.id }).from(jobs)
      .where(and(like(jobs.externalId, "fst-%"), jobListsAnySkill(["Rust", " PYTHON "])))).map((r) => r.id);
    expect(either).toEqual([listed]);
  });

  // Above jit_above_cost (100,000) Postgres compiles the query, which cost production about 300 ms
  // (2026-12-07): the per-skill fallback alone cost about 98,000 per skill at 48,000 jobs.
  it(
    "keeps five-skill searchJobs and v1 filters under the JIT cost threshold at production's size",
    async () => {
      await client`
        INSERT INTO jobs (external_id, site, title, description, skills, updated_at)
        SELECT 'fst-bulk-' || g, 'greenhouse', 'Engineer ' || g, 'We build things',
          CASE WHEN g % 10 = 0 THEN '["Python", "SQL"]'::jsonb ELSE '[]'::jsonb END, now()
        FROM generate_series(1, 48000) AS g`;
      await client`
        INSERT INTO job_search_terms (id, terms, skill_keys)
        SELECT id, '{engineer,build}', CASE WHEN skills <> '[]'::jsonb THEN '{python,sql}' ELSE '{}' END::text[]
        FROM jobs WHERE external_id LIKE 'fst-bulk-%'`;
      await client`ANALYZE jobs`;
      await client`ANALYZE job_search_terms`;

      const skills = ["Python", "SQL", "Kubernetes", "Node.js", "Vendor Risk Management"];
      const cost = async (where: SQL) => {
        const query = db.select({ n: sql`count(*)` }).from(jobs).where(where).toSQL();
        const [row] = await client.unsafe(`EXPLAIN (FORMAT JSON) ${query.sql}`, query.params as never[]);
        return (row as unknown as { "QUERY PLAN": Array<{ Plan: { "Total Cost": number } }> })["QUERY PLAN"][0]!.Plan["Total Cost"];
      };
      const aliases = skills.flatMap(skillAliases);
      const v1 = or(jobListsAnySkillKey([...new Set(aliases.map(normalizeSkill))]), jobListsAnySkill(aliases))!;
      expect(await cost(skillsCondition(skills)!)).toBeLessThan(100_000);
      expect(await cost(v1)).toBeLessThan(100_000);
      // The fallback finds jobs without a side row first, through the primary keys, and checks
      // skills only on those: it never scans every job that lists skills (production: 80,993 → 4,684).
      expect(await cost(jobListsAnySkill(skills))).toBeLessThan(10_000);
    },
    120_000,
  );
});
