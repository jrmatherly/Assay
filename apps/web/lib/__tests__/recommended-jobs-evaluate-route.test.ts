/**
 * `POST /api/user/recommended-jobs/evaluate` evaluates the user's top unscored Best for me jobs in
 * the background, only when they turned automatic evaluation on in Settings. One run per user at a
 * time (per pod); each job counts against the automatic cap, and without paid access against the
 * daily evaluation limit too. Nothing is counted when there is nothing to evaluate.
 */
const mockAfter: Array<() => Promise<unknown>> = [];
jest.mock("next/server", () => ({
  ...jest.requireActual("next/server"),
  after: (fn: () => Promise<unknown>) => mockAfter.push(fn),
}));
const mockSelect = jest.fn();
jest.mock("../best-for-me", () => ({ selectBestForMe: (...a: unknown[]) => mockSelect(...a) }));
const mockLimit = jest.fn();
const mockAutoLimit = jest.fn();
jest.mock("@ever-hust/ai", () => ({
  BATCH_EVAL_MAX_CONCURRENCY: 5,
  checkEvaluationLimit: (...a: unknown[]) => mockLimit(...a),
  checkAutoEvaluationLimit: (...a: unknown[]) => mockAutoLimit(...a),
  peekEvaluationLimit: () => (mockLimit.getMockImplementation() as Limiter).peek(),
  peekAutoEvaluationLimit: () => (mockAutoLimit.getMockImplementation() as Limiter).peek(),
}));
const mockRun = jest.fn();
jest.mock("@ever-hust/triggers/work", () => ({ runBatchEvaluate: (...a: unknown[]) => mockRun(...a) }));
const mockPaid = { isActive: true };
jest.mock("../subscription-gate", () => ({ checkSubscription: async () => mockPaid }));
jest.mock("../get-session-user", () => ({
  requireSessionUser: async () => ({ id: "user-1", email: "user@example.com" }),
}));
jest.mock("../rate-limit", () => ({ applyRateLimit: () => null }));

import { POST } from "../../app/api/user/recommended-jobs/evaluate/route";

type Limiter = (() => Promise<{ allowed: boolean; remaining: number }>) & {
  peek: () => Promise<{ used: number; remaining: number; limit: number }>;
  taken: () => number;
};
/** A limiter with `n` tokens; `peek` reads the same counter without spending one. */
const allow = (n: number): Limiter => {
  let left = n;
  return Object.assign(
    async () => (left > 0 ? { allowed: true, remaining: --left } : { allowed: false, remaining: 0 }),
    { peek: async () => ({ used: n - left, remaining: left, limit: n }), taken: () => n - left },
  );
};
const autoTaken = () => (mockAutoLimit.getMockImplementation() as Limiter).taken();
const jobs = (...ids: number[]) => ids.map((id) => ({ id }));
async function post() {
  const res = await POST();
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
async function settle() {
  for (const fn of mockAfter.splice(0)) await fn();
}

beforeEach(async () => {
  await settle();
  mockSelect.mockReset().mockResolvedValue({ rows: jobs(9, 8, 7, 6, 5), total: 5, autoEvaluate: true });
  mockLimit.mockReset().mockImplementation(allow(10));
  mockAutoLimit.mockReset().mockImplementation(allow(20));
  mockRun.mockReset().mockResolvedValue({ evaluated: 5 });
  mockPaid.isActive = true;
  jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/user/recommended-jobs/evaluate", () => {
  it("answers off when the setting is not on", async () => {
    mockSelect.mockResolvedValue({ rows: jobs(9), total: 1, autoEvaluate: false });
    expect(await post()).toEqual({ status: 200, body: { started: false, reason: "off" } });
    expect(mockAutoLimit).not.toHaveBeenCalled();
    expect(mockAfter).toHaveLength(0);
  });

  it("starts on the top unscored jobs", async () => {
    expect(await post()).toEqual({ status: 202, body: { started: true, jobIds: [9, 8, 7, 6, 5] } });
    expect(mockSelect).toHaveBeenCalledWith("user-1", { limit: 5, offset: 0, unscoredOnly: true });
    expect(mockLimit).not.toHaveBeenCalled();
    await settle();
    expect(mockRun).toHaveBeenCalledWith({ userId: "user-1", jobIds: [9, 8, 7, 6, 5] });
  });

  it("counts nothing when no job is left", async () => {
    mockSelect.mockResolvedValue({ rows: [], total: 0, autoEvaluate: true });
    expect((await post()).body).toEqual({ started: false, reason: "nothing" });
    expect(mockAutoLimit).not.toHaveBeenCalled();
  });

  it("evaluates nothing past the daily limit", async () => {
    mockPaid.isActive = false;
    mockLimit.mockImplementation(allow(2));
    expect((await post()).body).toEqual({ started: true, jobIds: [9, 8] });
    await settle();

    mockLimit.mockImplementation(allow(0));
    expect((await post()).body).toEqual({ started: false, reason: "limit" });
    expect(mockAfter).toHaveLength(0);
  });

  it("applies the automatic cap to paid users", async () => {
    mockAutoLimit.mockImplementation(allow(1));
    expect((await post()).body).toEqual({ started: true, jobIds: [9] });
  });

  it("refuses a second run while one is in flight", async () => {
    expect((await post()).status).toBe(202);
    expect((await post()).body).toEqual({ started: false, reason: "in_flight", jobIds: [9, 8, 7, 6, 5] });
    await settle();
    expect((await post()).status).toBe(202);
  });

  it("marks the run before the first await, so two posts at once start one run", async () => {
    const [a, b] = await Promise.all([post(), post()]);
    expect([a.status, b.status].sort()).toEqual([200, 202]);
    expect(mockSelect).toHaveBeenCalledTimes(1);
  });

  it("clears the in-flight mark when the select throws", async () => {
    mockSelect.mockRejectedValueOnce(new Error("db down"));
    expect((await post()).status).toBe(500);
    expect((await post()).status).toBe(202);
  });

  it("clears the in-flight mark when the run fails", async () => {
    mockRun.mockRejectedValueOnce(Object.assign(new Error("Batch evaluation incomplete"), { cronStatus: 500 }));
    expect((await post()).status).toBe(202);
    await settle();
    expect(console.error).toHaveBeenCalledWith(
      "[best-for-me] auto-evaluate failed:",
      "Batch evaluation incomplete",
      500,
    );
    expect((await post()).status).toBe(202);
  });

  it("spends no automatic token past the daily limit", async () => {
    mockPaid.isActive = false;
    mockLimit.mockImplementation(allow(0));
    expect((await post()).body).toEqual({ started: false, reason: "limit" });
    expect(autoTaken()).toBe(0);
  });

  it("takes as many automatic tokens as jobs it starts", async () => {
    mockPaid.isActive = false;
    mockLimit.mockImplementation(allow(2));
    expect(((await post()).body.jobIds as number[]).length).toBe(2);
    expect(autoTaken()).toBe(2);
  });

  it("spends no automatic token when a chat evaluation takes the last free one first", async () => {
    mockPaid.isActive = false;
    // The peek sees 2 free tokens, but a chat evaluation spends one before the loop checks.
    const free = allow(1);
    mockLimit.mockImplementation(
      Object.assign(free, { peek: async () => ({ used: 0, remaining: 2, limit: 2 }) }),
    );
    expect((await post()).body).toEqual({ started: true, jobIds: [9] });
    expect(autoTaken()).toBe(1);
  });

  // Last: the failed-today memory is module state and would leak into the cases above.
  it("skips a job that failed today", async () => {
    mockRun.mockRejectedValueOnce(
      Object.assign(new Error("partial"), {
        cronStatus: 500,
        cronDetails: { failed: [{ jobId: 9, error: "x" }], interrupted: [] },
      }),
    );
    expect((await post()).status).toBe(202);
    await settle();
    await post();
    expect(mockSelect).toHaveBeenLastCalledWith(
      "user-1",
      expect.objectContaining({ excludeIds: expect.arrayContaining([9]) }),
    );
  });
});
