// The stored email_messages rows. The fake db applies each where to them, so a test sees which
// rows the prune selects, deletes and updates.
type Row = Record<string, unknown> & { id: number };
const mockRows: Row[] = [];
let mockUpdateError: Error | null = null;

jest.mock("@ever-hust/db", () => {
  type Pred = (r: Record<string, unknown>) => boolean;
  return {
    db: {
      select: () => ({
        from: () => ({
          where: (p: Pred) => ({
            orderBy: () => ({
              limit: async (n: number) =>
                mockRows
                  .filter(p)
                  .sort((a, b) => a.id - b.id)
                  .slice(0, n)
                  .map((r) => ({ ...r })),
            }),
          }),
        }),
      }),
      delete: () => ({
        where: async (p: Pred) => {
          for (let i = mockRows.length - 1; i >= 0; i--) if (p(mockRows[i]!)) mockRows.splice(i, 1);
        },
      }),
      update: () => ({
        set: (set: Record<string, unknown>) => ({
          where: async (p: Pred) => {
            if (mockUpdateError) {
              const err = mockUpdateError;
              mockUpdateError = null;
              throw err;
            }
            for (const r of mockRows) if (p(r)) Object.assign(r, set);
          },
        }),
      }),
    },
    // Each column is the row key it reads.
    emailMessages: {
      id: "id",
      userId: "userId",
      direction: "direction",
      categoryConfidence: "categoryConfidence",
      fromAddr: "fromAddr",
      replyTo: "replyTo",
      subject: "subject",
      snippet: "snippet",
      bodyText: "bodyText",
    },
  };
});
// Conditions become predicates over a row.
jest.mock("drizzle-orm", () => ({
  and:
    (...ps: Array<(r: Record<string, unknown>) => boolean>) =>
    (r: Record<string, unknown>) =>
      ps.every((p) => p(r)),
  eq: (c: string, v: unknown) => (r: Record<string, unknown>) => r[c] === v,
  gt: (c: string, v: number) => (r: Record<string, unknown>) => (r[c] as number) > v,
  isNull: (c: string) => (r: Record<string, unknown>) => r[c] == null,
  asc: (c: unknown) => c,
}));
const mockLoad = jest.fn();
jest.mock("../inbox-sync", () => ({ loadJobCandidates: (...a: unknown[]) => mockLoad(...a) }));
const mockClassify = jest.fn();
jest.mock("@ever-hust/ai", () => ({ classifyInboxEmail: (...a: unknown[]) => mockClassify(...a) }));

import { runInboxPrune } from "../inbox-prune";

const later = () => Date.now() + 60_000;
const row = (id: number, over: Partial<Row> = {}): Row => ({
  id,
  userId: "u1",
  direction: "inbound",
  category: null,
  categoryConfidence: null,
  fromAddr: "Recruiting <jobs@acme.com>",
  replyTo: null,
  subject: `Subject ${id}`,
  snippet: "snippet",
  bodyText: "body",
  bodyHtml: "<p>body</p>",
  ...over,
});
const newsletter = (id: number) => row(id, { fromAddr: "Weekly <news@newsletter.example>", subject: "This week" });
const labelled = (category: string, confidence = "high") => ({ kind: "labelled", classification: { category, confidence } });
const byId = (id: number) => mockRows.find((r) => r.id === id);

let warnSpy: jest.SpyInstance;
let errSpy: jest.SpyInstance;
beforeEach(() => {
  mockRows.length = 0;
  mockUpdateError = null;
  jest.clearAllMocks();
  mockLoad.mockResolvedValue([{ id: 1, name: "Acme", domain: "acme.com" }]);
  mockClassify.mockResolvedValue(labelled("interview"));
  warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
  errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  warnSpy.mockRestore();
  errSpy.mockRestore();
});

describe("runInboxPrune", () => {
  it("deletes a row that fails the sender check in delete mode, without asking the model", async () => {
    mockRows.push(newsletter(1));
    const res = await runInboxPrune({ mode: "delete", deadline: later() });
    expect(byId(1)).toBeUndefined();
    expect(mockClassify).not.toHaveBeenCalled();
    expect(res).toEqual({ mode: "delete", scanned: 1, deleted: 1, relabelled: 0, keptUnlabelled: 0, errored: 0, cursor: 1, done: true });
  });

  it("counts the same row in dry-run and leaves it untouched", async () => {
    mockRows.push(newsletter(1));
    const before = { ...newsletter(1) };
    const res = await runInboxPrune({ mode: "dry-run", deadline: later() });
    expect(byId(1)).toEqual(before);
    expect(res).toMatchObject({ mode: "dry-run", scanned: 1, deleted: 1, done: true });
  });

  it("dry-run writes nothing for a labelled row either", async () => {
    mockRows.push(row(1));
    const before = { ...row(1) };
    const res = await runInboxPrune({ mode: "dry-run", deadline: later() });
    expect(mockClassify).toHaveBeenCalledTimes(1);
    expect(byId(1)).toEqual(before);
    expect(res).toMatchObject({ relabelled: 1 });
  });

  it("deletes a row that passes the check and is labelled other", async () => {
    mockRows.push(row(1));
    mockClassify.mockResolvedValue(labelled("other"));
    const res = await runInboxPrune({ mode: "delete", deadline: later() });
    expect(byId(1)).toBeUndefined();
    expect(res).toMatchObject({ deleted: 1, relabelled: 0 });
  });

  it("labels a job-mail row with both values and drops its HTML", async () => {
    mockRows.push(row(1, { bodyText: null, snippet: "the snippet" }));
    const res = await runInboxPrune({ mode: "delete", deadline: later() });
    expect(mockClassify).toHaveBeenCalledWith({ from: "Recruiting <jobs@acme.com>", subject: "Subject 1", body: "the snippet" });
    expect(byId(1)).toMatchObject({ category: "interview", categoryConfidence: "high", bodyHtml: null });
    expect(res).toMatchObject({ relabelled: 1, deleted: 0 });
  });

  it("keeps a row unlabelled when no model is configured", async () => {
    mockRows.push(row(1, { category: "interview" }));
    mockClassify.mockResolvedValue({ kind: "no-model" });
    const res = await runInboxPrune({ mode: "delete", deadline: later() });
    expect(byId(1)).toMatchObject({ category: null, categoryConfidence: null, bodyHtml: null });
    expect(res).toMatchObject({ keptUnlabelled: 1, deleted: 0, relabelled: 0, done: true });
  });

  it("cuts a kept row's 30,000-character body to 20,000", async () => {
    mockRows.push(row(1, { bodyText: "x".repeat(30_000) }));
    mockClassify.mockResolvedValue({ kind: "no-model" });
    await runInboxPrune({ mode: "delete", deadline: later() });
    expect((byId(1)!.bodyText as string).length).toBe(20_000);
  });

  it("keeps a row the model cannot parse unlabelled, as with no model, and goes on", async () => {
    mockRows.push(row(1, { category: "rejection", bodyText: "x".repeat(30_000) }), row(2));
    mockClassify.mockResolvedValueOnce({ kind: "failed", reason: "unparseable" });
    const res = await runInboxPrune({ mode: "delete", deadline: later() });
    // The legacy keyword label and the HTML go; the row stays unconfident, so a later run tries it again.
    expect(byId(1)).toMatchObject({ category: null, categoryConfidence: null, bodyHtml: null });
    expect((byId(1)!.bodyText as string).length).toBe(20_000);
    expect(byId(2)).toMatchObject({ category: "interview" });
    expect(res).toMatchObject({ scanned: 2, keptUnlabelled: 1, relabelled: 1, cursor: 2, done: true });
  });

  it("dry-run counts an unparseable row and writes nothing", async () => {
    mockRows.push(row(1, { category: "rejection" }));
    const before = { ...row(1, { category: "rejection" }) };
    mockClassify.mockResolvedValueOnce({ kind: "failed", reason: "unparseable" });
    const res = await runInboxPrune({ mode: "dry-run", deadline: later() });
    expect(byId(1)).toEqual(before);
    expect(res).toMatchObject({ keptUnlabelled: 1, done: true });
  });

  it("stops before a row whose model call fails, so the next call retries it", async () => {
    mockRows.push(row(1), row(2), row(3));
    const untouched = [{ ...row(2) }, { ...row(3) }];
    mockClassify.mockResolvedValueOnce(labelled("interview")).mockResolvedValueOnce({ kind: "failed", reason: "error" });
    const res = await runInboxPrune({ mode: "delete", deadline: later() });
    expect(byId(1)).toMatchObject({ category: "interview" });
    expect([byId(2), byId(3)]).toEqual(untouched);
    expect(res).toMatchObject({ scanned: 1, relabelled: 1, cursor: 1, done: false });
  });

  it("counts a row whose write fails in errored, logs its code only and goes on", async () => {
    mockRows.push(row(1, { subject: "Secret offer from Acme" }), row(2));
    const before = { ...row(1, { subject: "Secret offer from Acme" }) };
    mockUpdateError = new Error('update "email_messages" failed: Secret offer from Acme');
    const res = await runInboxPrune({ mode: "delete", deadline: later() });
    expect(byId(2)).toMatchObject({ category: "interview" });
    expect(byId(1)).toEqual(before);
    expect(res).toMatchObject({ scanned: 2, relabelled: 1, errored: 1, cursor: 2, done: true });
    const logged = [...warnSpy.mock.calls, ...errSpy.mock.calls].flat().map(String);
    expect(logged).toContain("[inbox-prune] row 1: Error");
    expect(logged.some((a) => a.includes("Secret offer"))).toBe(false);
  });

  it("never selects outbound rows or rows that already have a confidence", async () => {
    mockRows.push(row(1, { direction: "outbound", fromAddr: "me@example.com" }), row(2, { categoryConfidence: "low", category: "other" }));
    const before = mockRows.map((r) => ({ ...r }));
    const res = await runInboxPrune({ mode: "delete", deadline: later() });
    expect(mockRows).toEqual(before);
    expect(mockClassify).not.toHaveBeenCalled();
    expect(res).toMatchObject({ scanned: 0, done: true });
  });

  it("loads each user's companies once per run", async () => {
    mockRows.push(row(1), row(2), row(3, { userId: "u2" }));
    await runInboxPrune({ mode: "dry-run", deadline: later() });
    expect(mockLoad.mock.calls).toEqual([["u1"], ["u2"]]);
  });

  it("walks past 200 rows in batches from the cursor", async () => {
    for (let id = 1; id <= 450; id++) mockRows.push(row(id));
    const res = await runInboxPrune({ mode: "dry-run", cursor: 10, deadline: later() });
    expect(res).toMatchObject({ scanned: 440, cursor: 450, done: true });
  });

  it("returns the given cursor when the deadline has already passed", async () => {
    mockRows.push(row(9));
    const res = await runInboxPrune({ mode: "delete", cursor: 5, deadline: Date.now() - 1 });
    expect(res).toMatchObject({ scanned: 0, cursor: 5, done: false });
    expect(byId(9)).toMatchObject({ category: null });
  });
});
