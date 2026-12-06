/**
 * Best for me automatic evaluation on the Jobs page: one POST per activation, then a reload of
 * the first page every 15 s until the started jobs carry a score or 12 polls have run. A note says
 * what is happening. The page's "Load more" appends without repeating a job that moved up.
 */
import { MAX_POLLS, POLL_MS, runAutoEvaluate } from "../auto-evaluate";
import { appendUnique, bestForMeOffset } from "../job-list";

function harness(answer: { status: number; body: Record<string, unknown> }) {
  const sleeps: number[] = [];
  const notes: (string | null)[] = [];
  const scored = new Set<number>();
  const deps = {
    post: jest.fn(async () => answer),
    sleep: jest.fn(async (ms: number) => {
      sleeps.push(ms);
    }),
    onProgress: jest.fn(async () => {}),
    isScored: (ids: number[]) => ids.every((id) => scored.has(id)),
    onNote: (note: string | null) => notes.push(note),
    signal: new AbortController().signal,
  };
  return { deps, sleeps, notes, scored };
}

describe("runAutoEvaluate", () => {
  it("posts once and polls until the jobs are scored", async () => {
    const h = harness({ status: 202, body: { started: true, jobIds: [9, 8] } });
    h.deps.onProgress.mockImplementation(async () => {
      if (h.deps.onProgress.mock.calls.length === 2) [9, 8].forEach((id) => h.scored.add(id));
    });

    await runAutoEvaluate(h.deps);
    expect(h.deps.post).toHaveBeenCalledTimes(1);
    expect(h.sleeps).toEqual([POLL_MS, POLL_MS]);
    expect(h.deps.onProgress).toHaveBeenCalledTimes(2);
    expect(h.notes).toEqual(["Scoring your top 2 jobs…", null]);
  });

  it("stops after 12 polls", async () => {
    const h = harness({ status: 202, body: { started: true, jobIds: [9] } });
    await runAutoEvaluate(h.deps);
    expect(MAX_POLLS).toBe(12);
    expect(h.deps.onProgress).toHaveBeenCalledTimes(12);
    expect(h.notes.at(-1)).toBeNull();
  });

  it("stops polling once aborted", async () => {
    const h = harness({ status: 202, body: { started: true, jobIds: [9] } });
    const controller = new AbortController();
    h.deps.signal = controller.signal;
    h.deps.onProgress.mockImplementation(async () => controller.abort());
    await runAutoEvaluate(h.deps);
    expect(h.deps.onProgress).toHaveBeenCalledTimes(1);
  });

  it("follows a run already in flight", async () => {
    const h = harness({ status: 200, body: { started: false, reason: "in_flight", jobIds: [4] } });
    h.deps.onProgress.mockImplementation(async () => {
      h.scored.add(4);
    });
    await runAutoEvaluate(h.deps);
    expect(h.notes).toEqual(["Scoring your top 1 jobs…", null]);
    expect(h.deps.onProgress).toHaveBeenCalledTimes(1);
  });

  it("sets no note once the user left", async () => {
    const h = harness({ status: 202, body: { started: true, jobIds: [9] } });
    const controller = new AbortController();
    h.deps.signal = controller.signal;
    h.deps.post.mockImplementation(async () => {
      controller.abort();
      return { status: 202, body: { started: true, jobIds: [9] } };
    });
    await runAutoEvaluate(h.deps);
    expect(h.notes).toEqual([]);
  });

  it("shows the limit note", async () => {
    const h = harness({ status: 200, body: { started: false, reason: "limit" } });
    await runAutoEvaluate(h.deps);
    expect(h.notes).toEqual(["Daily evaluation limit reached."]);
    expect(h.deps.onProgress).not.toHaveBeenCalled();
  });

  it("says nothing when the setting is off or nothing is left", async () => {
    for (const reason of ["off", "nothing", "in_flight"]) {
      const h = harness({ status: 200, body: { started: false, reason } });
      await runAutoEvaluate(h.deps);
      expect(h.notes).toEqual([]);
    }
  });

  it("says nothing when the request fails", async () => {
    const h = harness({ status: 500, body: { error: "x" } });
    h.deps.post.mockRejectedValueOnce(new Error("offline"));
    await runAutoEvaluate(h.deps);
    expect(h.notes).toEqual([]);
  });
});

describe("bestForMeOffset", () => {
  it("counts the jobs still shown, so hiding one does not skip the next", () => {
    expect(bestForMeOffset([{ id: 1 }, { id: 2 }, { id: 3 }], new Set([2]))).toBe(2);
  });
});

describe("appendUnique", () => {
  it("appends without duplicates", () => {
    const shown = [{ id: 1 }, { id: 2 }];
    expect(appendUnique(shown, [{ id: 2 }, { id: 3 }]).map((j) => j.id)).toEqual([1, 2, 3]);
  });
});
