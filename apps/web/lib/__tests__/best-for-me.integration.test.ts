import { db, evaluations, jobNotExpired, jobSearchTerms, jobs, locationWords, userJobs, users } from "@ever-hust/db";
import { jobSearchTerms as searchTermsOf, jobSkillKeys } from "@ever-hust/utils";
import { eq, like, sql } from "drizzle-orm";

/**
 * Opt-in integration test: the Best for me query (`selectBestForMe`) against a REAL Postgres, since
 * rendering the SQL cannot catch what Postgres rejects (a literal ORDER BY position, an array
 * expanded into a parameter list, a raw Date under postgres-js).
 *
 *   BEST_FOR_ME_IT_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55450/hust_test
 *
 * The database must be a throwaway one whose name ends in `_it` or `_test`: each test empties
 * `evaluations`, `user_jobs` and `jobs`, and the suite ends with `TRUNCATE jobs ... CASCADE`, which also
 * empties every table that references jobs. The schema must already be pushed. Skipped when unset.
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

import { locationHitsTable, selectBestForMe } from "../best-for-me";
import { matchProfile } from "../match-profile";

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

/** Writes the job's `job_search_terms` row, as the sync does. */
async function indexTerms(id: number): Promise<void> {
  const [job] = await db
    .select({ title: jobs.title, skills: jobs.skills, description: jobs.description })
    .from(jobs)
    .where(eq(jobs.id, id));
  await db.insert(jobSearchTerms).values({ id, terms: searchTermsOf(job!), skillKeys: jobSkillKeys(job!.skills) });
}

const day = (n: number) => new Date(Date.UTC(2026, 11, n));
const ids = (rows: { id: number }[]) => rows.map((r) => r.id);

suite("selectBestForMe (real Postgres)", () => {
  const savedUrl = env.DATABASE_URL;

  beforeAll(() => {
    env.DATABASE_URL = url;
  });

  afterAll(async () => {
    // CI seeds after this test, and the E2E setup expects the seeded jobs to start at id 1.
    await db.execute(sql`TRUNCATE jobs RESTART IDENTITY CASCADE`);
    await db.delete(jobSearchTerms);
    await db.delete(users).where(sqlUserIds());
    await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
    if (savedUrl === undefined) delete env.DATABASE_URL;
    else env.DATABASE_URL = savedUrl;
  });

  beforeEach(async () => {
    await db.delete(evaluations);
    await db.delete(userJobs);
    await db.delete(jobs);
    // No foreign key to jobs, so deleting jobs leaves these.
    await db.delete(jobSearchTerms);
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

  it("applies the filter bar's filters to the list and the total", async () => {
    const remote = await seedJob({ title: "Go Engineer", isRemote: true, workMode: "remote" });
    await seedJob({ title: "Go Engineer", isRemote: false, workMode: "onsite" });
    await seedJob({ title: "Go Engineer", isRemote: false, workMode: "hybrid" });
    await seedJob({ title: "Rust Engineer", isRemote: true, workMode: "remote" });

    const { rows, total } = await selectBestForMe(USER, {
      limit: 25,
      offset: 0,
      filters: { isRemote: true, keywords: "go" },
    });
    expect(ids(rows)).toEqual([remote]);
    expect(total).toBe(1);
  });

  it("lists only this user's scored jobs when scoredOnly is set", async () => {
    const scored = await seedJob({ title: "Scored" });
    const otherUsers = await seedJob({ title: "Scored by someone else" });
    await seedJob({ title: "Unscored" });
    await score(scored, 70);
    await score(otherUsers, 90, `${USER}-other`);

    const { rows, total } = await selectBestForMe(USER, { limit: 25, offset: 0, scoredOnly: true });
    expect(ids(rows)).toEqual([scored]);
    expect(total).toBe(1);
  });

  it("leaves undated jobs out under a date-posted filter, as the search does", async () => {
    const recent = await seedJob({ title: "Recent", datePosted: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) });
    await seedJob({ title: "Old", datePosted: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) });
    await seedJob({ title: "Undated" });

    const { rows, total } = await selectBestForMe(USER, { limit: 25, offset: 0, filters: { postedWithinDays: 7 } });
    expect(ids(rows)).toEqual([recent]);
    expect(total).toBe(1);
  });

  describe("profile match", () => {
    async function profile(set: Partial<typeof users.$inferInsert>) {
      await db.update(users).set(set).where(eq(users.id, USER));
    }

    it("ranks unscored jobs by profile match", async () => {
      await profile({ skills: ["Go"], headline: "Go engineer", preferences: { remotePreference: "remote" } });
      const sales = await seedJob({ title: "Sales Associate", datePosted: day(9) });
      const go = await seedJob({ title: "Senior Go Engineer", skills: ["go"], isRemote: true, datePosted: day(1) });

      const { rows, profileEmpty } = await selectBestForMe(USER, { limit: 25, offset: 0 });
      expect(profileEmpty).toBe(false);
      expect(ids(rows)).toEqual([go, sales]);
      expect(rows[0]!.matchScore).toBe(35 + 5 + 10);
      // A posting that does not state a work mode is neutral, not on-site.
      expect(rows[1]!.matchScore).toBe(5);
    });

    // The page is ranked in a subquery and re-sorted outside it: the two orders must agree.
    it("pages through scored and unscored ties exactly as one long page", async () => {
      await profile({ headline: "Go engineer", preferences: { remotePreference: "remote" } });
      const seeded: number[] = [];
      for (let i = 0; i < 9; i++) {
        seeded.push(
          await seedJob({
            title: i % 3 === 0 ? `Go Engineer ${i}` : `Sales ${i}`,
            workMode: i % 2 ? "remote" : "onsite",
            datePosted: i % 4 === 0 ? null : day(i % 2),
          }),
        );
      }
      await score(seeded[1]!, 70);
      await score(seeded[2]!, 70);

      const all = await selectBestForMe(USER, { limit: 9, offset: 0 });
      const pages = [];
      for (const offset of [0, 3, 6]) pages.push(...(await selectBestForMe(USER, { limit: 3, offset })).rows);
      expect(pages.map((r) => [r.id, r.fitScore, r.matchScore])).toEqual(all.rows.map((r) => [r.id, r.fitScore, r.matchScore]));
      expect(ids(all.rows).slice(0, 2).sort()).toEqual([seeded[1], seeded[2]].sort());
    });

    it("gives remote points by work mode, reading is_remote for a row the backfill has not reached", async () => {
      await profile({ preferences: { remotePreference: "remote" } });
      const remote = await seedJob({ title: "A", workMode: "remote", isRemote: true });
      const unknown = await seedJob({ title: "B", workMode: "unknown" });
      const hybrid = await seedJob({ title: "C", workMode: "hybrid" });
      const onsite = await seedJob({ title: "D", workMode: "onsite" });
      const unreachedRemote = await seedJob({ title: "E", workMode: null, isRemote: true });
      const unreached = await seedJob({ title: "F", workMode: null, isRemote: false });

      const { rows } = await selectBestForMe(USER, { limit: 25, offset: 0 });
      const points = Object.fromEntries(rows.map((r) => [r.id, r.matchScore]));
      expect([remote, unknown, hybrid, onsite, unreachedRemote, unreached].map((id) => points[id])).toEqual([10, 5, 5, 3, 10, 5]);
    });

    it("scored jobs stay above any match", async () => {
      await profile({ skills: ["Go"], headline: "Go engineer" });
      const go = await seedJob({ title: "Go Engineer", skills: ["go"] });
      const scored = await seedJob({ title: "Sales Associate" });
      await score(scored, 10);

      expect(ids((await selectBestForMe(USER, { limit: 25, offset: 0 })).rows)).toEqual([scored, go]);
    });

    it("matches a headline with punctuation", async () => {
      await profile({ headline: `C++ & Node.js | Lead! "quoted" (it's)` });
      const other = await seedJob({ title: "Warehouse Operative", datePosted: day(9) });
      const node = await seedJob({ title: "Node.js Developer", datePosted: day(1) });

      expect(ids((await selectBestForMe(USER, { limit: 25, offset: 0 })).rows)).toEqual([node, other]);
    });

    it("ranks by date when the profile has no terms", async () => {
      const undated = await seedJob({ title: "Undated" });
      const newer = await seedJob({ title: "Newer", datePosted: day(5) });

      const { rows, profileEmpty } = await selectBestForMe(USER, { limit: 25, offset: 0 });
      expect(profileEmpty).toBe(true);
      expect(ids(rows)).toEqual([newer, undated]);
      expect(rows.map((r) => r.matchScore)).toEqual([0, 0]);
    });

    it("ignores a skills value that is not an array", async () => {
      await profile({ skills: ["Go"] });
      const broken = await seedJob({ title: "Broken skills" });
      await db.execute(sql`update jobs set skills = 'null'::jsonb where id = ${broken}`);
      const go = await seedJob({ title: "Go job", skills: ["Go", "Docker"] });

      expect(ids((await selectBestForMe(USER, { limit: 25, offset: 0 })).rows)).toEqual([go, broken]);
    });

    describe("skills in the posting's text", () => {
      const pointsOf = async () =>
        Object.fromEntries((await selectBestForMe(USER, { limit: 50, offset: 0 })).rows.map((r) => [r.id, r.matchScore]));
      const withTerms = async (job: JobSeed) => {
        const id = await seedJob(job);
        await indexTerms(id);
        return id;
      };
      // Jobs that mention none of the skills, so no skill reaches the ubiquity guard by accident.
      const fillers = async (n: number) => {
        for (let i = 0; i < n; i++) await withTerms({ title: `Warehouse operative ${i}`, description: "Lifting boxes" });
      };

      it("counts listed and mentioned skills alike, never short skills in prose or scattered phrase words", async () => {
        await profile({ skills: ["Kubernetes", "Go", "Generative AI (GenAI)", "Vendor Risk Management", "C#"] });
        await fillers(10);
        const mentions = await withTerms({ title: "Platform engineer", description: "We run Kubernetes and GenAI services" });
        const prose = await withTerms({ title: "Sales lead", description: "Help us go to market" });
        const listedGo = await withTerms({ title: "Backend engineer", skills: ["go"] });
        const scattered = await withTerms({
          title: "Product manager",
          description: "product management, vendor onboarding, risk reviews",
        });
        const sharp = await withTerms({ title: "Developer", description: "Strong C# skills" });
        const unindexed = await seedJob({ title: "Cluster admin", skills: ["kubernetes"] });

        const points = await pointsOf();
        expect([mentions, prose, listedGo, scattered, sharp, unindexed].map((id) => points[id])).toEqual([10, 0, 5, 0, 5, 5]);
      });

      it("drops text points for a skill most postings mention, but still counts it where listed", async () => {
        await profile({ skills: ["Communication"] });
        const talkers: number[] = [];
        for (let i = 0; i < 10; i++) talkers.push(await withTerms({ title: `Role ${i}`, description: "Good communication skills" }));
        const listed = await withTerms({ title: "Support role", skills: ["Communication"] });

        const points = await pointsOf();
        expect(talkers.map((id) => points[id])).toEqual(Array(10).fill(0));
        expect(points[listed]).toBe(5);
      });

      // The ubiquity check counts rows before distinct jobs: two aliases mentioned by the same jobs
      // double the rows (4 > 2, the limit for 10 jobs) but not the jobs (2), so the skill keeps its points.
      it("counts jobs, not alias mentions, against the ubiquity limit", async () => {
        await profile({ skills: ["Kubernetes"] });
        await fillers(8);
        const both = [
          await withTerms({ title: "Platform engineer", description: "Kubernetes and K8s daily" }),
          await withTerms({ title: "SRE", description: "Kubernetes (K8s) clusters" }),
        ];
        const points = await pointsOf();
        expect(both.map((id) => points[id])).toEqual([5, 5]);
      });
    });

    it("matches a location part, a level and a salary floor", async () => {
      await profile({
        preferences: { locations: ["Berlin, Germany"], roleLevel: ["Senior"], salaryMin: 100000, salaryCurrency: "EUR" },
      });
      const none = await seedJob({ title: "Elsewhere", locationCity: "Paris", datePosted: day(9) });
      const berlin = await seedJob({
        title: "Berlin role",
        locationCity: "Berlin",
        jobLevel: "Senior",
        salaryMax: "9000",
        salaryCurrency: "EUR",
        salaryInterval: "Monthly",
      });

      const { rows } = await selectBestForMe(USER, { limit: 25, offset: 0 });
      expect(ids(rows)).toEqual([berlin, none]);
      expect(rows[0]!.matchScore).toBe(10 + 5 + 5);
    });

    it("a location matches whole words", async () => {
      await profile({ preferences: { locations: ["US"] } });
      const uk = await seedJob({ title: "A", locationCity: "Austin", locationCountry: "UK" });
      const usa = await seedJob({ title: "B", locationCity: "Austin", locationCountry: "USA" });
      const states = await seedJob({ title: "C", locationCity: "Remote", locationCountry: "United States" });
      const points = async () =>
        Object.fromEntries((await selectBestForMe(USER, { limit: 25, offset: 0 })).rows.map((r) => [r.id, r.matchScore]));
      const byId = await points();
      expect([uk, usa, states].map((id) => byId[id])).toEqual([0, 10, 10]);

      await profile({ preferences: { locations: ["Washington D.C."] } });
      const dc = await seedJob({ title: "D", locationCity: "Washington D.C.", locationCountry: "United States" });
      expect((await points())[dc]).toBe(10);
    });

    it("a location part matches across punctuation Postgres's parser would read as one word", async () => {
      await profile({ preferences: { locations: ["Atlanta", "Louis"] } });
      const slash = await seedJob({ title: "A", locationCity: "Atlanta/Remote" });
      const dotted = await seedJob({ title: "B", locationCity: "St.Louis", locationState: "MO" });
      const texas = await seedJob({ title: "C", locationCity: "Austin", locationState: "TX" });
      const byId = Object.fromEntries((await selectBestForMe(USER, { limit: 25, offset: 0 })).rows.map((r) => [r.id, r.matchScore]));
      expect([slash, dotted, texas].map((id) => byId[id])).toEqual([10, 10, 0]);
    });

    // Accepted 2026-12-08: a multi-word part is a phrase over the city, state and country together.
    it("a multi-word part matches across the city, state and country", async () => {
      await profile({ preferences: { locations: ["Atlanta GA"] } });
      const atlanta = await seedJob({ title: "A", locationCity: "Atlanta", locationState: "GA", locationCountry: "US" });
      const elsewhere = await seedJob({ title: "B", locationCity: "Savannah", locationState: "GA", locationCountry: "US" });
      const byId = Object.fromEntries((await selectBestForMe(USER, { limit: 25, offset: 0 })).rows.map((r) => [r.id, r.matchScore]));
      expect([atlanta, elsewhere].map((id) => byId[id])).toEqual([10, 0]);
    });

    // Production's database uses the C locale, where `[:alnum:]` is ASCII only and every other
    // non-ASCII character counts as a letter, so the input is collated "C" here too (CI runs
    // en_US). Common non-ASCII punctuation must be listed as a break (a decoded &nbsp; is U+00A0),
    // and CJK letters such as 々 must not be.
    it("locationWords breaks words at non-ASCII punctuation but keeps non-ASCII letters", async () => {
      const [row] = await db.execute<{ words: string }>(
        sql`select ${locationWords(sql`(${"Atlanta,\u00a0GA – «Paris»·Montréal 東京\u3000Köln 代々木"}::text collate "C")`)} as words`,
      );
      expect(row!.words).toBe("Atlanta GA Paris Montréal 東京 Köln 代々木");
    });

    it("a location part does not match a Texas city for US", async () => {
      await profile({ preferences: { locations: ["US"] } });
      const texas = await seedJob({ title: "A", locationCity: "Austin", locationState: "TX" });
      const byId = Object.fromEntries((await selectBestForMe(USER, { limit: 25, offset: 0 })).rows.map((r) => [r.id, r.matchScore]));
      expect(byId[texas]).toBe(0);
    });

    it("the location lookup reads jobs_location_search_idx", async () => {
      const hits = locationHitsTable(matchProfile({ skills: null, cvParsedData: null, preferences: { locations: ["US"] }, headline: null }))!;
      const plan = await db.transaction(async (tx) => {
        await tx.execute(sql`set local enable_seqscan = off`);
        return tx.execute(sql`explain select * from ${hits}`);
      });
      expect(JSON.stringify(plan)).toContain("jobs_location_search_idx");
    });

    const titled = async (titles: string[]) => {
      const out: Record<string, number> = {};
      for (const title of titles) out[title] = await seedJob({ title });
      return out;
    };
    const titlePoints = async () =>
      Object.fromEntries((await selectBestForMe(USER, { limit: 25, offset: 0 })).rows.map((r) => [r.title, r.matchScore]));

    it("a headline earns title points by the share of its words", async () => {
      await profile({ headline: "Software Engineer" });
      await titled(["Software Engineer", "Support Engineer", "Accountant"]);
      expect(await titlePoints()).toEqual({ "Software Engineer": 35, "Support Engineer": 18, Accountant: 0 });
    });

    // Target roles replace the headline, and score only when the title holds every word of one role.
    describe("target roles", () => {

      it("needs every word of a role, level words stripped when two words remain", async () => {
        await profile({ headline: "Data Analyst", preferences: { targetRoles: ["Senior Platform Engineer"] } });
        await titled(["Senior Platform Engineer", "Software Engineer", "Data Analyst"]);
        expect(await titlePoints()).toEqual({ "Senior Platform Engineer": 35, "Software Engineer": 0, "Data Analyst": 0 });
      });

      it("keeps a role whole when stripping would leave one word", async () => {
        await profile({ preferences: { targetRoles: ["Staff Engineer"] } });
        await titled(["Staff Engineer", "Software Engineer"]);
        expect(await titlePoints()).toEqual({ "Staff Engineer": 35, "Software Engineer": 0 });
      });

      it("counts stop words as no word, so Head of Product stays whole", async () => {
        await profile({ preferences: { targetRoles: ["Head of Product"] } });
        await titled(["Head of Product", "Product Designer"]);
        expect(await titlePoints()).toEqual({ "Head of Product": 35, "Product Designer": 0 });
      });

      it("scores a title that matches any one of the roles", async () => {
        await profile({ preferences: { targetRoles: ["Platform Engineer", "Data Scientist"] } });
        await titled(["Lead Data Scientist", "Platform Engineer II", "Data Engineer"]);
        expect(await titlePoints()).toEqual({ "Lead Data Scientist": 35, "Platform Engineer II": 35, "Data Engineer": 0 });
      });

      it("gives no title points to a role of stop words", async () => {
        await profile({ preferences: { targetRoles: ["The"] } });
        await titled(["The Engineer"]);
        expect(await titlePoints()).toEqual({ "The Engineer": 0 });
      });
    });

    it("says whether automatic evaluation is on", async () => {
      expect((await selectBestForMe(USER, { limit: 1, offset: 0 })).autoEvaluate).toBe(false);
      await profile({ preferences: { autoEvaluateBestForMe: true } });
      expect((await selectBestForMe(USER, { limit: 1, offset: 0 })).autoEvaluate).toBe(true);
    });
  });

  it("lists unseen jobs after live ones", async () => {
    const unseen = await seedJob({ title: "Scored, unseen", updatedAt: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000) });
    await score(unseen, 95);
    const live = await seedJob({ title: "Unscored, seen today" });

    const { rows, total } = await selectBestForMe(USER, { limit: 25, offset: 0 });
    expect(ids(rows)).toEqual([live, unseen]);
    expect(total).toBe(2);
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

  describe("expired jobs", () => {
    const dayMs = 24 * 60 * 60 * 1000;
    const yesterday = () => new Date(Date.now() - dayMs);
    const tomorrow = () => new Date(Date.now() + dayMs);

    it("leaves out expired jobs", async () => {
      await seedJob({ title: "Marked expired", liveness: "expired" });
      await seedJob({ title: "Past its date", expiresAt: yesterday() });
      const scoredPast = await seedJob({ title: "Scored, past its date", expiresAt: yesterday() });
      await score(scoredPast, 95);
      const uncertain = await seedJob({ title: "Uncertain", liveness: "uncertain" });
      const future = await seedJob({ title: "Expires tomorrow", expiresAt: tomorrow() });

      const { rows, total } = await selectBestForMe(USER, { limit: 25, offset: 0 });
      expect(ids(rows).sort()).toEqual([uncertain, future].sort());
      expect(total).toBe(2);
    });

    it("does not pick an expired job to evaluate", async () => {
      await seedJob({ title: "Unscored, expired", liveness: "expired" });
      const open = await seedJob({ title: "Unscored, open" });

      const { rows } = await selectBestForMe(USER, { limit: 5, offset: 0, unscoredOnly: true });
      expect(ids(rows)).toEqual([open]);
    });

    it("jobNotExpired keeps a job whose expiry equals now", async () => {
      const now = new Date(Date.UTC(2026, 11, 7, 12, 0, 0));
      const atNow = await seedJob({ title: "Expires now", expiresAt: now });
      await seedJob({ title: "Expired a second ago", expiresAt: new Date(now.getTime() - 1000) });

      const kept = await db.select({ id: jobs.id }).from(jobs).where(jobNotExpired(now));
      expect(ids(kept)).toEqual([atNow]);
    });
  });
});

/** Both test users, by id prefix. */
function sqlUserIds() {
  return like(users.id, `${USER}%`);
}
