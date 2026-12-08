// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { test, expect } from "../helpers/rate-limit";
import { seededJobIds } from "../seeded-jobs";

test.use({ storageState: "tests/e2e/.auth/user.json" });

test.describe("Authenticated — favorites", () => {
  test("toggle a favorite on, see it listed, then remove it", async ({ request }) => {
    const [jobId] = await seededJobIds();
    const add = await request.post("/api/user/favorites", { data: { jobId } });
    expect(add.status()).toBe(200);

    const list = await request.get("/api/user/favorites");
    expect(list.status()).toBe(200);
    const ids = (await list.json()).favoriteJobIds as number[];
    expect(ids).toContain(jobId);

    const remove = await request.delete("/api/user/favorites", {
      data: { jobId },
    });
    expect(remove.status()).toBe(200);
  });
});
