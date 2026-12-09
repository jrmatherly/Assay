import { randomBytes } from "node:crypto";

/**
 * Opt-in integration test: `ensureJobsColumns`, run at every pod start, must not queue for a lock on
 * `jobs` when nothing is missing. A queued ALTER (ACCESS EXCLUSIVE) holds up every read of `jobs`
 * until the transaction ahead of it ends, up to a sync statement's 60 s.
 *
 *   USER_PREFS_IT_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55450/hust_test
 *
 * Runs in its own schema with a small `jobs` table (through `search_path`), so it never alters the
 * shared database's tables. Skipped when unset.
 */

const env = process.env as Record<string, string | undefined>;
const url = env.USER_PREFS_IT_DATABASE_URL;
const dbName = url ? new URL(url).pathname.replace(/^\//, "") : "";
const enabled = Boolean(url) && /(_it|_test)$/.test(dbName);
const suite = enabled ? describe : describe.skip;

// `postgres` is CommonJS (`export =`); give it a `default` so the real clients connect under Jest.
jest.mock("postgres", () => {
  const actual = jest.requireActual("postgres");
  return Object.assign(actual, { default: actual });
});

import postgres from "postgres";
import { ensureJobsColumns } from "@ever-hust/db/ensure-columns";

suite("ensureJobsColumns (real Postgres)", () => {
  // Above the function's own 5 s limit, so a regression fails on its error, not Jest's.
  jest.setTimeout(15_000);
  const schema = `ensure_cols_it_${randomBytes(4).toString("hex")}`;
  const scopedUrl = () => {
    const u = new URL(url!);
    u.searchParams.set("search_path", schema);
    return u.toString();
  };
  const admin = postgres(url ?? "postgres://unused", {
    max: 2,
    onnotice: () => {},
  });

  const columns = async () =>
    (
      await admin<{ column_name: string }[]>`
        select column_name from information_schema.columns
        where table_schema = ${schema} and table_name = 'jobs' order by column_name`
    ).map((r) => r.column_name);

  /** Holds ACCESS SHARE on the scratch `jobs`, as an open sync or read transaction does. */
  const holdReadLock = async () => {
    const conn = await admin.reserve();
    await conn`begin`;
    await conn.unsafe(`lock table "${schema}".jobs in access share mode`);
    return async () => {
      await conn`rollback`;
      conn.release();
    };
  };

  beforeEach(async () => {
    await admin.unsafe(`drop schema if exists "${schema}" cascade`);
    await admin.unsafe(`create schema "${schema}"`);
    await admin.unsafe(`create table "${schema}".jobs (id text primary key)`);
  });

  afterAll(async () => {
    await admin.unsafe(`drop schema if exists "${schema}" cascade`);
    await admin.end();
  });

  it("adds the missing columns and the index", async () => {
    await ensureJobsColumns(scopedUrl());

    expect(await columns()).toEqual([
      "description_complete",
      "id",
      "latitude",
      "longitude",
      "posting_fingerprint",
      "work_mode",
    ]);
    const [index] =
      await admin`select to_regclass(${`"${schema}".jobs_lat_lng_idx`}) is not null as found`;
    expect(index!.found).toBe(true);
  });

  it("builds only the index when every column exists", async () => {
    await ensureJobsColumns(scopedUrl());
    await admin.unsafe(`drop index "${schema}".jobs_lat_lng_idx`);

    await ensureJobsColumns(scopedUrl());

    const [index] =
      await admin`select to_regclass(${`"${schema}".jobs_lat_lng_idx`}) is not null as found`;
    expect(index!.found).toBe(true);
  });

  it("takes no lock on jobs when nothing is missing", async () => {
    await ensureJobsColumns(scopedUrl());
    const release = await holdReadLock();
    try {
      const started = Date.now();
      await ensureJobsColumns(scopedUrl());
      // Below the 2 s lock timeout, so this fails only when the step waited for the lock.
      expect(Date.now() - started).toBeLessThan(1_500);
    } finally {
      await release();
    }
  });

  it("gives up on a lock it can't get within the lock timeout", async () => {
    const release = await holdReadLock();
    try {
      await expect(ensureJobsColumns(scopedUrl())).rejects.toThrow(
        /lock timeout/,
      );
    } finally {
      await release();
    }
    expect(await columns()).toEqual(["id"]);
  });
});
