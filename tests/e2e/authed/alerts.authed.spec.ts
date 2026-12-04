// This `test` has a `request` that waits out a 429: every authed spec shares one rate-limit budget.
import { test, expect } from "../helpers/rate-limit";

test.use({ storageState: "tests/e2e/.auth/user.json" });

test.describe("Authenticated — job alerts (#MVP)", () => {
  test("GET lists the user's alerts", async ({ request }) => {
    const res = await request.get("/api/user/alerts");
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { alerts: unknown[] };
    expect(Array.isArray(body.alerts)).toBe(true);
  });

  test("POST rejects an invalid body before any subscription check", async ({ request }) => {
    // An unknown frequency fails Zod validation (400) ahead of the Pro gate.
    // (`email` is optional now: alerts always go to the account email.)
    const res = await request.post("/api/user/alerts", {
      data: { frequency: "hourly" },
    });
    expect(res.status()).toBe(400);
  });

  test("POST creates an alert for a user with no subscription while payments are off", async ({ request }) => {
    // The seeded test user has no subscription, and the CI build leaves payments off, so every
    // signed-in user who is not a guest gets alerts (hasPaidAccess).
    const res = await request.post("/api/user/alerts", {
      data: {
        frequency: "daily",
        email: "e2e+alerts@hust.so",
        criteria: { keywords: ["typescript"], remoteType: "remote" },
      },
    });
    expect(res.status()).toBe(201);
    const { alert } = (await res.json()) as { alert: { id: number } };
    // Each user may hold 20 alerts, so a rerun must not pile them up.
    const deleted = await request.delete("/api/user/alerts", { data: { id: alert.id } });
    expect(deleted.ok()).toBe(true);
  });
});
