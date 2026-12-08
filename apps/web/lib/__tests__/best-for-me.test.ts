/**
 * `withFitStale` marks each job's stored fit as stale when its evaluation's input fingerprint
 * differs from the user's current one or is missing (saved before fingerprints and deal-breakers),
 * false when they match, and null for a job with no evaluation.
 */
jest.mock("@ever-hust/db", () => ({ ...jest.requireActual("@ever-hust/db/schema"), db: {} }));
jest.mock("@ever-hust/ai", () => ({
  ...jest.requireActual("@ever-hust/ai/evaluation/fingerprint"),
  ...jest.requireActual("@ever-hust/ai/evaluation/scoring"),
}));

import { jobs, locationSearchVector } from "@ever-hust/db";
import { sql as sql_ } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  locationHitsTable,
  MENTION_UBIQUITY_MAX,
  profileMatchScore,
  remotePoints,
  skillPointsTable,
  titleHitsTable,
  withFitStale,
} from "../best-for-me";
import { matchProfile } from "../match-profile";

const job = (id: number, fitScore: number | null, fitFingerprint: string | null) => ({
  id,
  fitScore,
  fitBand: fitScore === null ? null : "worth_it",
  fitFingerprint,
});

describe("withFitStale", () => {
  it("marks each job by its stored fingerprint against the user's current one", () => {
    const rows = withFitStale(
      [job(1, 90, "now"), job(2, 80, "before"), job(3, 70, null), job(4, null, null)],
      "now",
    );
    expect(rows.map((r) => [r.id, r.fitStale])).toEqual([
      [1, false],
      [2, true],
      [3, true],
      [4, null],
    ]);
    expect(rows[0]).not.toHaveProperty("fitFingerprint");
  });

  it("marks nothing stale without a current fingerprint", () => {
    expect(withFitStale([job(1, 90, "x")], null)[0]!.fitStale).toBeNull();
  });
});

describe("remotePoints", () => {
  // Preference down the side, the job's work mode across: remote, hybrid, onsite, unknown.
  // From the evaluation's scoreRemote table, so the two never disagree about a work mode.
  it.each([
    ["remote", [10, 5, 3, 5]],
    ["hybrid", [8, 10, 8, 5]],
    ["onsite", [5, 8, 10, 5]],
  ] as const)("gives a %s preference %j", (pref, points) => {
    expect((["remote", "hybrid", "onsite", "unknown"] as const).map((mode) => remotePoints(pref, mode))).toEqual(points);
  });
});

describe("skillPointsTable", () => {
  // Postgres rejects ragged 2-D arrays, so each alias's text terms travel as one "|"-joined string.
  it("sends each alias's text terms as one string, beside the index of its skill", () => {
    const { skills } = matchProfile({
      skills: ["Kubernetes", "Go", "Generative AI (GenAI)"],
      cvParsedData: null,
      preferences: null,
      headline: null,
    });
    const { sql, params } = new PgDialect().sqlToQuery(skillPointsTable(skills));
    expect(params).toEqual(
      expect.arrayContaining([
        // Synonyms (K8s, Golang) belong to their skill's index.
        ["kubernetes", "k8s", "golang", "generative ai|ai genai", "generative ai", "genai"],
        [0, 0, 1, 2, 2, 2],
        ["kubernetes", "k8s", "go", "golang", "generative ai genai", "generative ai", "genai"],
        [0, 0, 1, 1, 2, 2, 2],
      ]),
    );
    expect(sql).toContain("string_to_array(a.words, '|')");
    // Jobs without a side row are found first through the primary keys, never by scanning every
    // job that lists skills (production 2026-12-08, the same fallback in searchJobs: 56.5 ms against
    // 21.7 ms), and only those that list skills are checked.
    expect(sql).toMatch(/missing as \(\s*select m\.id from "jobs" m where not exists \(select 1 from "job_search_terms" t where t\.id = m\.id\)\s*\)/);
    expect(sql).toMatch(/from missing join "jobs" j on j\.id = missing\.id[\s\S]*where jsonb_array_length\(/);
    expect(MENTION_UBIQUITY_MAX).toBe(0.2);
  });
});

describe("locationHitsTable", () => {
  const withLocations = (locations: string[]) =>
    matchProfile({ skills: null, cvParsedData: null, preferences: { locations }, headline: null });
  const vector = () => new PgDialect().sqlToQuery(locationSearchVector(jobs.locationCity, jobs.locationState, jobs.locationCountry)).sql;

  // The lookup must repeat jobs_location_search_idx's expression, or the planner skips the index.
  it("matches location parts through the location index", () => {
    const { sql, params } = new PgDialect().sqlToQuery(locationHitsTable(withLocations(["Atlanta, GA"]))!);
    expect(sql).toContain(`from "jobs" where ${vector()} @@ `);
    expect(sql).toMatch(/\) loc_hit$/);
    expect(params).toContainEqual(["Atlanta", "GA"]);
  });

  it("never sends a part without a letter or digit, and is null when none is left", () => {
    const { params } = new PgDialect().sqlToQuery(locationHitsTable(withLocations(["--", "Köln", "東京"]))!);
    expect(params).toContainEqual(["Köln", "東京"]);
    expect(locationHitsTable(withLocations(["--, ..."]))).toBeNull();
    expect(locationHitsTable(withLocations([]))).toBeNull();
  });

  it("leaves the location out of the per-row score, which reads loc_hit instead", () => {
    const { sql } = new PgDialect().sqlToQuery(
      profileMatchScore(withLocations(["US"]), null, null, sql_`coalesce(loc_hit.points, 0)`)!,
    );
    expect(sql).toContain("coalesce(loc_hit.points, 0)");
    expect(sql).not.toContain("~*");
    expect(sql).not.toContain("location_city");
  });
});

describe("titleHitsTable", () => {
  // The lookup must repeat jobs_title_search_idx's expression exactly, or the planner skips the index.
  it("matches target roles through the title index", () => {
    const profile = matchProfile({ skills: null, cvParsedData: null, preferences: { targetRoles: ["Staff Platform Engineer"] }, headline: null });
    const { sql } = new PgDialect().sqlToQuery(titleHitsTable(profile)!);
    expect(sql).toContain(`from "jobs" where to_tsvector('english', "jobs"."title") @@ `);
    expect(sql).toMatch(/\) title_hit$/);
  });

  it("titleHitsTable repeats the index expression for each lexeme probe", () => {
    const profile = matchProfile({ skills: null, cvParsedData: null, preferences: null, headline: "Platform engineer" });
    const { sql } = new PgDialect().sqlToQuery(titleHitsTable(profile)!);
    expect(sql).toContain(`to_tsvector('english', "jobs"."title") @@ to_tsquery('simple'`);
    expect(sql).toMatch(/\) title_hit$/);
  });

  it("is null without a headline or target roles", () => {
    expect(titleHitsTable(matchProfile({ skills: ["Go"], cvParsedData: null, preferences: null, headline: null }))).toBeNull();
  });
});
