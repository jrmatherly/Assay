import { db, evaluations, jobs, userJobs, users } from "@ever-hust/db";
import { like } from "drizzle-orm";

/**
 * Opt-in integration test: the Best for me query (`selectBestForMe`) against a REAL Postgres, since
 * rendering the SQL cannot catch what Postgres rejects (a literal ORDER BY position, an array
 * expanded into a parameter list, a raw Date under postgres-js).
 *
 *   BEST_FOR_ME_IT_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55450/hust_test
 *
 * The database must be a throwaway one whose name ends in `_it` or `_test`: each test empties
 * `evaluations`, `user_jobs` and `jobs`. The schema must already be pushed. Skipped when unset.
 */

const env = process.env as Record<string, string | undefined>;
const url = env.BEST_FOR_ME_IT_DATABASE_URL;
const dbName = url ? new URL(url).pathname.replace(/^\//, "") : "";
const enabled = Boolean(url) && /(_it|_test)$/.test(dbName);
const suite = enabled ? describe : describe.skip;

jest.mock("postgres", () => {
  const actual = jest.requireActual("postgres");
  return Object.assign(actual, { default: actual });
});

import { selectBestForMe } from "../best-for-me";

const USER = "best-for-me-it-user";
let seq = 0;

type JobSeed = Partial<typeof jobs.$inferInsert> & { title: string };

async function seedJob(job: JobSeed): Promise<number> {
  seq += 1;
  const [row] = await db
    .insert(jobs)
    .values({ externalId: `bfm-${seq}`, site: "test", ...job })
    .returning({ id: jobs.id });
  return row!.id;
}

async function score(jobId: number, value: number, userId = USER): Promise<void> {
  await db.insert(evaluations).values({
    userId,
    jobId,
    score: value,
    score5: value / 20,
    band: "worth_it",
    jobFamily: "software",
    archetype: "ic",
    dimensions: [],
    blocks: {} as never,
    recommendation: "",
  });
}

const day = (n: number) => new Date(Date.UTC(2026, 11, n));
const ids = (rows: { id: number }[]) => rows.map((r) => r.id);

suite("selectBestForMe (real Postgres)", () => {
  const savedUrl = env.DATABASE_URL;

  beforeAll(() => {
    env.DATABASE_URL = url;
  });

  afterAll(async () => {
    await db.delete(users).where(sqlUserIds());
    await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
    if (savedUrl === undefined) delete env.DATABASE_URL;
    else env.DATABASE_URL = savedUrl;
  });

  beforeEach(async () => {
    await db.delete(evaluations);
    await db.delete(userJobs);
    await db.delete(jobs);
    await db.delete(users).where(sqlUserIds());
    await db.insert(users).values([
      { id: USER, email: `${USER}@example.test`, name: "Best for me IT" },
      { id: `${USER}-other`, email: `${USER}-other@example.test`, name: "Other IT" },
    ]);
  });

  it("puts scored jobs first, then dated jobs newest first, undated last", async () => {
    const undated = await seedJob({ title: "Undated" });
    const older = await seedJob({ title: "Older", datePosted: day(1) });
    const newer = await seedJob({ title: "Newer", datePosted: day(5) });
    const scoredLow = await seedJob({ title: "Scored low", datePosted: day(2) });
    const scoredHigh = await seedJob({ title: "Scored high" });
    await score(scoredLow, 40);
    await score(scoredHigh, 90);

    const { rows, total } = await selectBestForMe(USER, { limit: 25, offset: 0 });
    expect(ids(rows)).toEqual([scoredHigh, scoredLow, newer, older, undated]);
    expect(total).toBe(5);
    expect(rows[0]).toMatchObject({ fitScore: 90, fitBand: "worth_it" });
  });

  it("breaks ties by id, so two requests return the same order", async () => {
    const seeded: number[] = [];
    for (let i = 0; i < 6; i++) seeded.push(await seedJob({ title: `Undated ${i}` }));

    const first = await selectBestForMe(USER, { limit: 25, offset: 0 });
    const second = await selectBestForMe(USER, { limit: 25, offset: 0 });
    expect(ids(first.rows)).toEqual([...seeded].sort((a, b) => b - a));
    expect(ids(second.rows)).toEqual(ids(first.rows));
  });

  it("pages without repeats", async () => {
    for (let i = 0; i < 6; i++) await seedJob({ title: `Job ${i}`, datePosted: i % 2 ? day(3) : null });

    const all = await selectBestForMe(USER, { limit: 6, offset: 0 });
    const pageOne = await selectBestForMe(USER, { limit: 3, offset: 0 });
    const pageTwo = await selectBestForMe(USER, { limit: 3, offset: 3 });
    expect([...ids(pageOne.rows), ...ids(pageTwo.rows)]).toEqual(ids(all.rows));
  });

  it("leaves hidden jobs out of the list and the total", async () => {
    const kept = await seedJob({ title: "Kept" });
    const hidden = await seedJob({ title: "Hidden" });
    await db.insert(userJobs).values({ userId: USER, jobId: hidden, status: "hidden" });
    // Another user's hidden row changes nothing for this user.
    await db.insert(userJobs).values({ userId: `${USER}-other`, jobId: kept, status: "hidden" });

    const { rows, total } = await selectBestForMe(USER, { limit: 25, offset: 0 });
    expect(ids(rows)).toEqual([kept]);
    expect(total).toBe(1);
  });

  it("unscoredOnly returns only jobs without this user's evaluation", async () => {
    const mine = await seedJob({ title: "Scored by me" });
    const theirs = await seedJob({ title: "Scored by someone else" });
    const none = await seedJob({ title: "Not scored" });
    await score(mine, 70);
    await score(theirs, 70, `${USER}-other`);

    const { rows } = await selectBestForMe(USER, { limit: 25, offset: 0, unscoredOnly: true });
    expect(ids(rows).sort()).toEqual([theirs, none].sort());
  });
});

/** Both test users, by id prefix. */
function sqlUserIds() {
  return like(users.id, `${USER}%`);
}
