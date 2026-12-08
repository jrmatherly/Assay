// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { test, expect } from "../helpers/rate-limit";
import { seededJobIds } from "../seeded-jobs";

test.use({ storageState: "tests/e2e/.auth/user.json" });

test.describe("Authenticated — hidden jobs", () => {
  test("hide a job, see it listed, then unhide it", async ({ request }) => {
    // The third seeded job: independent of the favorited, evaluated and applied ones.
    const jobId = (await seededJobIds())[2]!;
    const hide = await request.post("/api/user/hidden-jobs", { data: { jobId } });
    expect(hide.status()).toBe(200);
    expect((await hide.json()).hidden).toBe(true);

    const list = await request.get("/api/user/hidden-jobs");
    expect(list.status()).toBe(200);
    const ids = (await list.json()).hiddenJobIds as number[];
    expect(ids).toContain(jobId);

    const unhide = await request.delete(`/api/user/hidden-jobs?jobId=${jobId}`);
    expect(unhide.status()).toBe(200);
  });

  test("POST rejects a malformed body", async ({ request }) => {
    const res = await request.post("/api/user/hidden-jobs", { data: { jobId: "nope" } });
    expect(res.status()).toBe(400);
  });
});
