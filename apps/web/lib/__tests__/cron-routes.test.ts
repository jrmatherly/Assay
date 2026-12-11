/**
 * /api/cron/* routes: guarded by CRON_SECRET, call their work function with the validated body,
 * answer 2xx only for a clean run and map every failure to a non-2xx (never "200 with errors").
 */
import * as fs from "node:fs";
import * as path from "node:path";

jest.mock("@ever-hust/triggers/work", () => {
  const errors = jest.requireActual("../../../../packages/triggers/src/work/errors");
  // The window-end check is pure (no database), and the request schema uses it: keep it real.
  const alertWindow = jest.requireActual("../../../../packages/triggers/src/work/alert-window");
  return {
    ...errors,
    ...alertWindow,
    runCleanup: jest.fn(),
    cleanupExpiredJobs: jest.fn(),
    runJobAlerts: jest.fn(),
    runFollowUpNudges: jest.fn(),
    processFunnelSnapshots: jest.fn(),
    runBatchEvaluate: jest.fn(),
    runBackfillWorkMode: jest.fn(),
    runBackfillCoordinates: jest.fn(),
    runFillSearchTerms: jest.fn(),
    runPurgeOutOfCountry: jest.fn(),
    withEmailRunLock: jest.fn((_names: string[], work: () => Promise<unknown>) => work()),
    resolveFollowUpNudgesEnabled: jest.fn(() => true),
  };
});
jest.mock("../inbox-prune", () => ({ runInboxPrune: jest.fn() }));

import {
  CronInputError,
  CronWorkError,
  cleanupExpiredJobs,
  processFunnelSnapshots,
  resolveFollowUpNudgesEnabled,
  runBackfillCoordinates,
  runBackfillWorkMode,
  runBatchEvaluate,
  runFillSearchTerms,
  runPurgeOutOfCountry,
  runCleanup,
  runFollowUpNudges,
  runJobAlerts,
  withEmailRunLock,
} from "@ever-hust/triggers/work";
import { runInboxPrune } from "../inbox-prune";
import { CRON_ENDPOINTS } from "../../../../packages/triggers/src/cron-endpoints";
import * as cleanupRoute from "../../app/api/cron/cleanup/route";
import * as cleanupExpiredJobsRoute from "../../app/api/cron/cleanup-expired-jobs/route";
import * as jobAlertsRoute from "../../app/api/cron/job-alerts/route";
import * as followUpNudgesRoute from "../../app/api/cron/follow-up-nudges/route";
import * as funnelSnapshotsRoute from "../../app/api/cron/funnel-snapshots/route";
import * as batchEvaluateRoute from "../../app/api/cron/batch-evaluate/route";
import * as backfillWorkModeRoute from "../../app/api/cron/backfill-work-mode/route";
import * as backfillCoordinatesRoute from "../../app/api/cron/backfill-coordinates/route";
import * as fillSearchTermsRoute from "../../app/api/cron/fill-search-terms/route";
import * as purgeOutOfCountryRoute from "../../app/api/cron/purge-out-of-country/route";
import * as inboxPruneRoute from "../../app/api/cron/inbox-prune/route";

const env = process.env as Record<string, string | undefined>;
const saved = { CRON_SECRET: env.CRON_SECRET, NODE_ENV: env.NODE_ENV };
const SECRET = "route-test-secret";

function post(route: { POST: (r: Request) => Promise<Response> }, body?: unknown, auth = `Bearer ${SECRET}`) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (auth) headers.Authorization = auth;
  return route.POST(
    new Request("http://localhost/api/cron/x", {
      method: "POST",
      headers,
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

const mocked = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as jest.Mock;

let errSpy: jest.SpyInstance;
beforeEach(() => {
  env.CRON_SECRET = SECRET;
  env.NODE_ENV = "production";
  jest.clearAllMocks();
  errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  errSpy.mockRestore();
  env.CRON_SECRET = saved.CRON_SECRET;
  env.NODE_ENV = saved.NODE_ENV;
});

const routes = [
  { name: "cleanup", route: cleanupRoute, work: runCleanup, body: {}, expectArgs: [{ mode: undefined }] },
  { name: "cleanup-expired-jobs", route: cleanupExpiredJobsRoute, work: cleanupExpiredJobs, body: {}, expectArgs: [{ mode: undefined }] },
  { name: "job-alerts", route: jobAlertsRoute, work: runJobAlerts, body: { frequencies: ["daily", "twice_daily"] }, expectArgs: [["daily", "twice_daily"], { windowEnd: undefined }] },
  { name: "follow-up-nudges", route: followUpNudgesRoute, work: runFollowUpNudges, body: {}, expectArgs: [] },
  { name: "funnel-snapshots", route: funnelSnapshotsRoute, work: processFunnelSnapshots, body: {}, expectArgs: [] },
  { name: "backfill-work-mode", route: backfillWorkModeRoute, work: runBackfillWorkMode, body: {}, expectArgs: [] },
  { name: "backfill-coordinates", route: backfillCoordinatesRoute, work: runBackfillCoordinates, body: {}, expectArgs: [{}] },
  {
    name: "backfill-coordinates (cursor)",
    route: backfillCoordinatesRoute,
    work: runBackfillCoordinates,
    body: { cursor: 7 },
    expectArgs: [{ cursor: 7 }],
  },
  { name: "purge-out-of-country", route: purgeOutOfCountryRoute, work: runPurgeOutOfCountry, body: {}, expectArgs: [{}] },
  {
    name: "purge-out-of-country (delete)",
    route: purgeOutOfCountryRoute,
    work: runPurgeOutOfCountry,
    body: { mode: "delete", countries: ["US"], excludeSites: ["lever"], cursor: 9 },
    expectArgs: [{ mode: "delete", countries: ["US"], excludeSites: ["lever"], cursor: 9 }],
  },
  {
    name: "inbox-prune",
    route: inboxPruneRoute,
    work: runInboxPrune,
    body: {},
    expectArgs: [{ mode: "dry-run", cursor: undefined, deadline: expect.any(Number) }],
  },
  {
    name: "inbox-prune (delete)",
    route: inboxPruneRoute,
    work: runInboxPrune,
    body: { mode: "delete", cursor: 9 },
    expectArgs: [{ mode: "delete", cursor: 9, deadline: expect.any(Number) }],
  },
  { name: "fill-search-terms", route: fillSearchTermsRoute, work: runFillSearchTerms, body: {}, expectArgs: [{}] },
  {
    name: "fill-search-terms (rewrite)",
    route: fillSearchTermsRoute,
    work: runFillSearchTerms,
    body: { mode: "rewrite", cursor: 5 },
    expectArgs: [{ mode: "rewrite", cursor: 5 }],
  },
  {
    name: "batch-evaluate",
    route: batchEvaluateRoute,
    work: runBatchEvaluate,
    body: { userId: "u1", jobIds: [3, 4], max: 2 },
    expectArgs: [{ userId: "u1", jobIds: [3, 4], max: 2 }],
  },
];

describe.each(routes)("POST /api/cron/$name", ({ route, work, body, expectArgs }) => {
  it("401s without the secret and never runs the work", async () => {
    const res = await post(route, body, "");
    expect(res.status).toBe(401);
    expect(work).not.toHaveBeenCalled();
  });

  it("401s with a wrong secret", async () => {
    expect((await post(route, body, "Bearer wrong")).status).toBe(401);
    expect(work).not.toHaveBeenCalled();
  });

  it("503s (fail closed) when CRON_SECRET is unset in production", async () => {
    delete env.CRON_SECRET;
    expect((await post(route, body)).status).toBe(503);
    expect(work).not.toHaveBeenCalled();
  });

  it("runs the work with the validated body and returns its counters", async () => {
    mocked(work).mockResolvedValue({ sent: 3 });
    const res = await post(route, body);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(work).toHaveBeenCalledTimes(1);
    expect(mocked(work).mock.calls[0]).toEqual(expectArgs);
    const json = await res.json();
    expect(json).toMatchObject({ ok: true, result: { sent: 3 } });
    expect(typeof json.durationMs).toBe("number");
  });

  it("maps a partial failure (CronWorkError) to 500 with the counters in details", async () => {
    mocked(work).mockRejectedValue(new CronWorkError("2 failed", { sent: 1, failed: 2 }));
    const res = await post(route, body);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "2 failed", details: { sent: 1, failed: 2 } });
  });

  it("maps an unexpected error to 500", async () => {
    mocked(work).mockRejectedValue(new Error("DATABASE_URL environment variable is required"));
    const res = await post(route, body);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("DATABASE_URL environment variable is required");
  });
});

describe("request validation", () => {
  it("cleanup refuses a request to escalate to delete (only JOBS_CLEANUP_MODE can)", async () => {
    const res = await post(cleanupRoute, { mode: "delete" });
    expect(res.status).toBe(400);
    expect(runCleanup).not.toHaveBeenCalled();
  });

  it("cleanup passes a dry-run request through", async () => {
    mocked(runCleanup).mockResolvedValue({ mode: "dry-run" });
    expect((await post(cleanupRoute, { mode: "dry-run" })).status).toBe(200);
    expect(runCleanup).toHaveBeenCalledWith({ mode: "dry-run" });
  });

  it("cleanup accepts an empty body", async () => {
    mocked(runCleanup).mockResolvedValue({});
    expect((await post(cleanupRoute, undefined)).status).toBe(200);
  });

  it.each([
    [{ frequencies: [] }],
    [{ frequencies: ["hourly"] }],
    [{}],
    [{ frequencies: ["daily"], extra: true }],
  ])("job-alerts rejects %j with 400", async (b) => {
    expect((await post(jobAlertsRoute, b)).status).toBe(400);
    expect(runJobAlerts).not.toHaveBeenCalled();
  });

  it("job-alerts passes the window end through to the work", async () => {
    mocked(runJobAlerts).mockResolvedValue({ sent: 1 });
    const windowEnd = new Date(Date.now() - 60_000).toISOString();
    const res = await post(jobAlertsRoute, { frequencies: ["daily", "twice_daily"], windowEnd });
    expect(res.status).toBe(200);
    expect(runJobAlerts).toHaveBeenCalledWith(["daily", "twice_daily"], { windowEnd });
  });

  it("job-alerts without a window end leaves it to the work (the app clock)", async () => {
    mocked(runJobAlerts).mockResolvedValue({ sent: 0 });
    expect((await post(jobAlertsRoute, { frequencies: ["weekly"] })).status).toBe(200);
    expect(mocked(runJobAlerts).mock.calls[0]![1]).toEqual({ windowEnd: undefined });
  });

  it.each([
    ["not a date", "yesterday"],
    ["a number", 1790236800000],
    ["a date without a time", "2026-09-25"],
    ["a time without an offset", "2026-09-25T08:00:00"],
    ["more than 5 min in the future", () => new Date(Date.now() + 60 * 60_000).toISOString()],
    ["more than 8 days old", () => new Date(Date.now() - 9 * 24 * 60 * 60_000).toISOString()],
  ])("job-alerts rejects a window end that is %s with 400", async (_label, value) => {
    const windowEnd = typeof value === "function" ? value() : value;
    const res = await post(jobAlertsRoute, { frequencies: ["daily"], windowEnd });
    expect(res.status).toBe(400);
    expect(runJobAlerts).not.toHaveBeenCalled();
  });

  it("rejects a non-JSON body with 400", async () => {
    expect((await post(jobAlertsRoute, "not json")).status).toBe(400);
  });

  it.each([
    [{ userId: "", jobIds: [1] }],
    [{ userId: "u", jobIds: [] }],
    [{ userId: "u", jobIds: [1.5] }],
    [{ userId: "u", jobIds: [1], max: 1000 }],
  ])("batch-evaluate rejects %j with 400", async (b) => {
    expect((await post(batchEvaluateRoute, b)).status).toBe(400);
    expect(runBatchEvaluate).not.toHaveBeenCalled();
  });

  it.each([
    [{ mode: "update" }],
    [{ mode: "rewrite", cursor: -1 }],
    [{ mode: "rewrite", cursor: 1.5 }],
    [{ cursor: 5 }],
    [{ mode: "rewrite", extra: true }],
  ])("fill-search-terms rejects %j with 400", async (b) => {
    expect((await post(fillSearchTermsRoute, b)).status).toBe(400);
    expect(runFillSearchTerms).not.toHaveBeenCalled();
  });

  it.each([[{ cursor: -1 }], [{ cursor: 1.5 }], [{ cursor: "5" }], [{ cursor: 5, extra: true }]])(
    "backfill-coordinates rejects %j with 400",
    async (b) => {
      expect((await post(backfillCoordinatesRoute, b)).status).toBe(400);
      expect(runBackfillCoordinates).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ mode: "purge" }],
    [{ countries: [] }],
    [{ countries: "US" }],
    [{ excludeSites: [""] }],
    [{ cursor: -1 }],
    [{ cursor: 2147483648 }],
    [{ mode: "delete", extra: true }],
  ])("purge-out-of-country rejects %j with 400", async (b) => {
    expect((await post(purgeOutOfCountryRoute, b)).status).toBe(400);
    expect(runPurgeOutOfCountry).not.toHaveBeenCalled();
  });

  it.each([[{ mode: "purge" }], [{ cursor: -1 }], [{ cursor: 2147483648 }], [{ cursor: 1.5 }], [{ mode: "delete", extra: true }]])(
    "inbox-prune rejects %j with 400",
    async (b) => {
      expect((await post(inboxPruneRoute, b)).status).toBe(400);
      expect(runInboxPrune).not.toHaveBeenCalled();
    },
  );

  it("fill-search-terms runs the fill on an empty body", async () => {
    mocked(runFillSearchTerms).mockResolvedValue({ written: 0 });
    expect((await post(fillSearchTermsRoute, undefined)).status).toBe(200);
    expect(runFillSearchTerms).toHaveBeenCalledWith({});
  });

  describe("fill-search-terms warns when it had to write missing side rows", () => {
    const WARNING = "[fill-search-terms] wrote 2 missing side rows";
    let warnSpy: jest.SpyInstance;
    beforeEach(() => {
      warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => warnSpy.mockRestore());

    it("fill mode warns once when rows were written", async () => {
      mocked(runFillSearchTerms).mockResolvedValue({ written: 2, pruned: 0, remaining: 0, flushFailures: 0 });
      expect((await post(fillSearchTermsRoute, {})).status).toBe(200);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(WARNING);
    });

    it("fill mode stays quiet when nothing was missing", async () => {
      mocked(runFillSearchTerms).mockResolvedValue({ written: 0, pruned: 0, remaining: 0, flushFailures: 0 });
      expect((await post(fillSearchTermsRoute, {})).status).toBe(200);
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it("rewrite mode never warns", async () => {
      mocked(runFillSearchTerms).mockResolvedValue({ written: 2, flushFailures: 0, cursor: 9, done: true });
      expect((await post(fillSearchTermsRoute, { mode: "rewrite" })).status).toBe(200);
      expect(warnSpy).not.toHaveBeenCalled();
    });
  });

  it("batch-evaluate maps an unknown user (CronInputError 404) to 404", async () => {
    mocked(runBatchEvaluate).mockRejectedValue(new CronInputError("User not found.", 404));
    const res = await post(batchEvaluateRoute, { userId: "ghost", jobIds: [1] });
    expect(res.status).toBe(404);
  });
});

describe("email run lock", () => {
  it("job-alerts takes one lock per frequency in the request", async () => {
    mocked(runJobAlerts).mockResolvedValue({ sent: 1 });
    expect((await post(jobAlertsRoute, { frequencies: ["daily", "twice_daily"] })).status).toBe(200);
    expect(withEmailRunLock).toHaveBeenCalledWith(["job-alerts/daily", "job-alerts/twice_daily"], expect.any(Function));
  });

  it("follow-up-nudges takes its lock when enabled", async () => {
    mocked(runFollowUpNudges).mockResolvedValue({ sent: 1 });
    expect((await post(followUpNudgesRoute, {})).status).toBe(200);
    expect(withEmailRunLock).toHaveBeenCalledWith(["follow-up-nudges"], expect.any(Function));
  });

  it("follow-up-nudges takes no lock when disabled", async () => {
    mocked(resolveFollowUpNudgesEnabled).mockReturnValueOnce(false);
    mocked(runFollowUpNudges).mockResolvedValue({ skipped: "disabled" });
    expect((await post(followUpNudgesRoute, {})).status).toBe(200);
    expect(runFollowUpNudges).toHaveBeenCalledTimes(1);
    expect(withEmailRunLock).not.toHaveBeenCalled();
  });

  it("job-alerts answers 409 and runs nothing when the lock is held", async () => {
    mocked(withEmailRunLock).mockRejectedValueOnce(new CronWorkError("locked", { skipped: "locked" }, 409));
    expect((await post(jobAlertsRoute, { frequencies: ["daily"] })).status).toBe(409);
    expect(runJobAlerts).not.toHaveBeenCalled();
  });
});

describe("route segment config", () => {
  it.each(routes)("$name is a dynamic Node route with a maxDuration", ({ route }) => {
    const r = route as { runtime?: string; dynamic?: string; maxDuration?: number };
    expect(r.runtime).toBe("nodejs");
    expect(r.dynamic).toBe("force-dynamic");
    expect(r.maxDuration).toBeGreaterThanOrEqual(120);
    expect(r.maxDuration).toBeLessThanOrEqual(300);
  });

  it("every endpoint a Trigger task calls has a route file", () => {
    const appDir = path.resolve(__dirname, "../../app");
    for (const endpoint of Object.values(CRON_ENDPOINTS)) {
      const file = path.join(appDir, ...endpoint.split("/").filter(Boolean), "route.ts");
      expect(`${endpoint}: ${fs.existsSync(file)}`).toBe(`${endpoint}: true`);
    }
  });
});
