// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { test, expect } from "../helpers/rate-limit";
import { seededJobIds } from "../seeded-jobs";

test.use({ storageState: "tests/e2e/.auth/user.json" });

test.describe("Authenticated — Best for me recommendations (#3)", () => {
  test("ranks the user's highest-fit evaluated job first", async ({ request }) => {
    const res = await request.get("/api/user/recommended-jobs?limit=25");
    expect(res.status()).toBe(200);

    const body = (await res.json()) as {
      jobs: Array<{ id: number; fitScore: number | null; fitBand: string | null; matchScore: number }>;
      total: number;
      profileEmpty: boolean;
    };
    expect(typeof body.profileEmpty).toBe("boolean");
    expect(body.jobs.every((j) => typeof j.matchScore === "number")).toBe(true);
    expect(Array.isArray(body.jobs)).toBe(true);
    expect(body.jobs.length).toBeGreaterThan(0);

    // auth.setup seeds a 95-score evaluation for the second seeded job. The real-LLM spec (same
    // user) may also persist a live-scored evaluation for job 1, so assert the ranking, not a
    // fixed winner: scored jobs come first, highest score first, and that job is among them with 95.
    const evaluatedJobId = (await seededJobIds())[1];
    const scores = body.jobs.map((j) => j.fitScore);
    const firstUnscored = scores.indexOf(null);
    const scored = (firstUnscored === -1 ? scores : scores.slice(0, firstUnscored)) as number[];
    expect(scored.length).toBeGreaterThan(0);
    expect(scored).toEqual([...scored].sort((a, b) => b - a));
    expect(body.jobs.find((j) => j.id === evaluatedJobId)?.fitScore).toBe(95);

    // Un-evaluated jobs still appear (null fitScore), after the scored ones.
    expect(firstUnscored).toBeGreaterThan(-1);
    expect(scores.slice(firstUnscored).every((s) => s === null)).toBe(true);
  });

  test("does not start automatic evaluation while the setting is off", async ({ request }) => {
    // The e2e user never turns on Settings → Best for me → "Score my top jobs automatically".
    const res = await request.post("/api/user/recommended-jobs/evaluate");
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ started: false, reason: "off" });
  });
});
