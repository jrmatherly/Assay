// The user's applied/saved jobs that syncAccount's candidate query returns.
const mockJobRows: { id: number; name: string | null; url: string | null }[] = [];
// What reaches the database: every insert attempted, every account update with its where.
const mockInserts: Record<string, unknown>[] = [];
const mockUpdates: { set: Record<string, unknown>; where: unknown }[] = [];
const mockOrderBy: unknown[][] = [];
let mockInsertResult: (values: Record<string, unknown>) => Promise<unknown[]> = async () => [{ id: 1 }];

jest.mock("@ever-hust/db", () => {
  // A drizzle select chain: every builder call returns the chain, awaiting it gives the job rows.
  const select = (): unknown => {
    const p: unknown = new Proxy(function () {}, {
      get: (_t, prop) =>
        prop === "then"
          ? (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
              Promise.resolve(mockJobRows).then(res, rej)
          : prop === "orderBy"
            ? (...args: unknown[]) => (mockOrderBy.push(args), p)
            : () => p,
    });
    return p;
  };
  return {
    db: {
      select,
      insert: () => ({
        values: (values: Record<string, unknown>) => ({
          onConflictDoNothing: () => ({
            returning: () => {
              mockInserts.push(values);
              return mockInsertResult(values);
            },
          }),
        }),
      }),
      update: () => ({
        set: (set: Record<string, unknown>) => ({
          where: (where: unknown) => {
            mockUpdates.push({ set, where });
            return Promise.resolve();
          },
        }),
      }),
    },
    emailAccounts: { id: "id", uidValidity: "uid_validity", lastUid: "last_uid" },
    emailMessages: { id: "message_row_id" },
    userJobs: { userId: "user_id", jobId: "job_id", status: "status", updatedAt: "updated_at" },
    jobs: { id: "jobs.id" },
  };
});
// Each condition becomes plain data, so a test can read an update's where.
jest.mock("drizzle-orm", () => ({
  and: (...a: unknown[]) => ({ and: a }),
  or: (...a: unknown[]) => ({ or: a }),
  eq: (c: unknown, v: unknown) => ({ eq: [c, v] }),
  lt: (c: unknown, v: unknown) => ({ lt: [c, v] }),
  isNull: (c: unknown) => ({ isNull: c }),
  inArray: (c: unknown, v: unknown) => ({ inArray: [c, v] }),
  asc: (c: unknown) => ({ asc: c }),
  desc: (c: unknown) => ({ desc: c }),
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({ sql: strings.join("?"), values }),
}));
const mockFetchEnvelopes = jest.fn();
const mockFetchBodies = jest.fn();
jest.mock("../mail", () => ({
  fetchNewEnvelopes: (...a: unknown[]) => mockFetchEnvelopes(...a),
  fetchTextBodies: (...a: unknown[]) => mockFetchBodies(...a),
}));
// The stored-parent lookup is covered in inbox-thread.test.ts; here no parent is ever stored.
jest.mock("../inbox-thread", () => {
  const actual = jest.requireActual("../inbox-thread");
  return { ...actual, resolveThreadKey: async (_accountId: number, m: unknown) => actual.threadKeyOf(m) };
});
const mockClassify = jest.fn();
jest.mock("@ever-hust/ai", () => ({ classifyInboxEmail: (...a: unknown[]) => mockClassify(...a) }));
jest.mock("../inbox", () => ({ resolveMailConfig: jest.fn() }));
const mockSuggest = jest.fn();
jest.mock("../application-pipeline", () => ({ suggestStageFromEmail: (...a: unknown[]) => mockSuggest(...a) }));

import { matchJob, syncAccount } from "../inbox-sync";
import { type MailEnvelope } from "../mail";
import { threadKeyOf } from "../inbox-thread";
import { resolveMailConfig, type EmailAccountRow } from "../inbox";
import { MailHostRefusedError } from "../mail-host-guard";
import { BODY_MAX_BYTES, ENVELOPES_PER_RUN, FIRST_SYNC_LOOKBACK_DAYS } from "../inbox-limits";

const job = (id: number, name: string | null, domain: string | null) => ({ id, name, domain });

describe("matchJob domain matching", () => {
  const candidates = [job(1, "Box", "box.com")];

  it("does not match a sender whose domain merely ends with the company domain", () => {
    expect(matchJob(candidates, "x@dropbox.com", "Update", "Thanks")).toBeNull();
  });

  it("matches the exact domain", () => {
    expect(matchJob(candidates, "x@box.com", "Update", "Thanks")).toBe(1);
  });

  it("matches a subdomain of the company domain", () => {
    expect(matchJob(candidates, "x@mail.box.com", "Update", "Thanks")).toBe(1);
    expect(matchJob(candidates, "Recruiting <x@mail.box.com>", null, null)).toBe(1);
  });

  it("does not match a job board's domain to a saved job from that board", () => {
    const linkedInJob = job(3, "Acme Corp", "linkedin.com");
    expect(matchJob([linkedInJob], "jobalerts-noreply@linkedin.com", "New jobs for you", null)).toBeNull();
  });

  it("does not let a short domain match unrelated longer ones", () => {
    expect(matchJob([job(2, null, "x.com")], "a@netflix.com", null, null)).toBeNull();
  });
});

describe("matchJob name matching", () => {
  const candidates = [job(7, "Meta", null)];

  it("does not match a name inside a longer word", () => {
    expect(matchJob(candidates, null, "Your documents", "metadata attached")).toBeNull();
  });

  it("matches the name as a whole word", () => {
    expect(matchJob(candidates, null, "Interview at Meta", "See you soon")).toBe(7);
    expect(matchJob(candidates, null, null, "Thanks, Meta.")).toBe(7);
  });

  it("keeps the 4-character minimum", () => {
    expect(matchJob([job(8, "IBM", null)], null, "Interview at IBM", null)).toBeNull();
  });

  it("does not throw on names with regex characters", () => {
    const c = [job(9, "C++ Labs", null)];
    expect(() => matchJob(c, null, "Hello", "body")).not.toThrow();
    expect(matchJob(c, null, "Interview with C++ Labs", null)).toBe(9);
    expect(() => matchJob([job(10, "(Acme [", null)], null, "x", "y")).not.toThrow();
  });

  it("returns null when the company name is missing", () => {
    expect(matchJob([job(11, null, null)], "a@b.com", "s", "b")).toBeNull();
  });
});

describe("matchJob ambiguity", () => {
  it("links nothing when the sender domain fits two jobs", () => {
    const c = [job(1, "Google", "google.com"), job(2, "Google", "google.com")];
    expect(matchJob(c, "Recruiting <no-reply@google.com>", "Your application", "Unfortunately")).toBeNull();
  });

  it("does not fall back to the name when the domain fits two jobs", () => {
    const c = [job(1, "Google", "google.com"), job(2, "Google Cloud", "google.com")];
    expect(matchJob(c, "x@google.com", "Interview at Google Cloud", null)).toBeNull();
  });

  it("still links when the domain fits one job and another job is named in the text", () => {
    const c = [job(1, "Acme", "acme.com"), job(2, "Globex", "globex.com")];
    expect(matchJob(c, "x@acme.com", "Acme vs Globex", null)).toBe(1);
  });

  it("links nothing when two jobs share the company name", () => {
    const c = [job(1, "Acme", "acme.com"), job(2, "Acme", "acme.com")];
    expect(matchJob(c, "no-reply@ats.example", "Your application to Acme", "Unfortunately")).toBeNull();
  });

  it("links nothing when the email names two different companies", () => {
    const c = [job(1, "Acme", null), job(2, "Globex", null)];
    expect(matchJob(c, "digest@jobs.example", "Acme and Globex are hiring", null)).toBeNull();
  });

  it("links by name when exactly one company is named", () => {
    const c = [job(1, "Acme", null), job(2, "Globex", null)];
    expect(matchJob(c, "no-reply@ats.example", "Your application to Acme", null)).toBe(1);
  });
});

describe("matchJob sender identity", () => {
  it("reads the domain from the address, not from an @ in the display name", () => {
    const c = [job(1, "Box", "box.com")];
    expect(matchJob(c, '"talent@box.com" <noreply@other.example>', "Update", "Thanks")).toBeNull();
    expect(matchJob(c, '"talent@other.example" <x@box.com>', "Update", "Thanks")).toBe(1);
  });
});

const LABEL_ERROR = "New mail could not be labelled. Assay will try again on the next sync.";
const CFG = { imapHost: "imap.example.com" };
const ACCOUNT = { id: 7, userId: "user-1", uidValidity: "1", lastUid: 100, labelFailures: null };

const account = (over: Partial<typeof ACCOUNT> | Record<string, unknown> = {}) =>
  ({ ...ACCOUNT, ...over }) as unknown as EmailAccountRow;

/** An envelope from the user's company (passes the sender check) unless `fromAddr` says otherwise. */
const DAY_MS = 24 * 60 * 60 * 1000;
// Relative to now, so the default envelope never ages past the sync's cutoff.
const RECEIVED_AT = new Date(Date.now() - DAY_MS);
const env = (uid: number, over: Partial<MailEnvelope> = {}): MailEnvelope => ({
  uid,
  messageId: `<m${uid}@acme.example>`,
  inReplyTo: null,
  references: [],
  fromAddr: "Acme Talent <talent@acme.example>",
  replyTo: null,
  toAddrs: "me@example.com",
  subject: `Your application ${uid}`,
  sentAt: new Date("2026-12-01T10:00:00.000Z"),
  receivedAt: RECEIVED_AT,
  ...over,
});
const newsletter = (uid: number) => env(uid, { fromAddr: "Deals <news@shop.example>", subject: "Weekend sale" });
const range = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i);

const labelled = (category: string, confidence = "high") => ({ kind: "labelled", classification: { category, confidence } });
const failed = (reason: "error" | "unparseable") => ({ kind: "failed", reason });

function mailbox(envelopes: MailEnvelope[], uidValidity = "1") {
  mockFetchEnvelopes.mockResolvedValue({ uidValidity, envelopes });
}

const watermarkWrites = () => mockUpdates.filter((u) => "lastUid" in u.set);
const savedLastUid = () => watermarkWrites().at(-1)?.set.lastUid;
const statusWrites = () => mockUpdates.filter((u) => "status" in u.set);
const statusWrite = () => statusWrites().at(-1)!;
const guarded = (where: unknown) => JSON.stringify(where).includes('{"isNull":"last_uid"}');
const insertedUids = () => mockInserts.map((v) => v.uid);
const logArgs = (...spies: jest.SpyInstance[]) =>
  spies.flatMap((s) => s.mock.calls.flat()).map((a) => (typeof a === "string" ? a : JSON.stringify(a) ?? String(a)));

let warn: jest.SpyInstance;
let error: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  mockInserts.length = 0;
  mockUpdates.length = 0;
  mockOrderBy.length = 0;
  mockInsertResult = async () => [{ id: 1 }];
  mockJobRows.length = 0;
  mockJobRows.push({ id: 3, name: "Acme", url: "https://www.acme.example" });
  (resolveMailConfig as jest.Mock).mockResolvedValue(CFG);
  mockFetchBodies.mockImplementation(async (_cfg: unknown, uids: number[]) => new Map(uids.map((u) => [u, `Body of ${u}`])));
  mockClassify.mockResolvedValue(labelled("rejection"));
  warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
  error = jest.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  warn.mockRestore();
  error.mockRestore();
});

describe("syncAccount: the sender check and the label decide what is stored", () => {
  it("downloads and stores only the envelope that passes the sender check", async () => {
    mailbox([newsletter(101), env(102), newsletter(103)]);

    const r = await syncAccount("user-1", account());

    expect(mockFetchBodies).toHaveBeenCalledTimes(1);
    expect(mockFetchBodies).toHaveBeenCalledWith(CFG, [102], BODY_MAX_BYTES, { deadline: undefined });
    expect(mockClassify).toHaveBeenCalledTimes(1);
    expect(insertedUids()).toEqual([102]);
    expect(JSON.stringify(mockInserts)).not.toMatch(/shop\.example|Weekend sale/);
    expect(r).toEqual({ fetched: 3, stored: 1 });
    expect(savedLastUid()).toBe(103);
  });

  it("stores nothing for mail labelled other, and still moves the watermark past it", async () => {
    mailbox([env(101)]);
    mockClassify.mockResolvedValue(labelled("other"));

    const r = await syncAccount("user-1", account());

    expect(mockInserts).toHaveLength(0);
    expect(r.stored).toBe(0);
    expect(savedLastUid()).toBe(101);
  });

  it("stores a labelled message with every column from its envelope and no HTML", async () => {
    mailbox([
      env(101, {
        replyTo: "Jobs <jobs@acme.example>",
        inReplyTo: "<sent-1@example.com>",
        references: ["<a@x>", "<b@y>"],
      }),
    ]);

    await syncAccount("user-1", account());

    expect(mockInserts).toHaveLength(1);
    const row = mockInserts[0]!;
    expect(row).toEqual({
      userId: "user-1",
      accountId: 7,
      uid: 101,
      messageId: "<m101@acme.example>",
      threadKey: threadKeyOf({ messageId: "<m101@acme.example>", inReplyTo: "<sent-1@example.com>", references: ["<a@x>", "<b@y>"] }),
      direction: "inbound",
      category: "rejection",
      categoryConfidence: "high",
      jobId: 3,
      fromAddr: "Acme Talent <talent@acme.example>",
      replyTo: "Jobs <jobs@acme.example>",
      toAddrs: "me@example.com",
      subject: "Your application 101",
      snippet: "Body of 101",
      bodyText: "Body of 101",
      inReplyTo: "<sent-1@example.com>",
      referencesHeader: "<a@x> <b@y>",
      sentAt: new Date("2026-12-01T10:00:00.000Z"),
      receivedAt: RECEIVED_AT,
    });
    expect(row).not.toHaveProperty("bodyHtml");
  });

  it("keeps two messages with the same subject from different senders in separate threads", async () => {
    mockJobRows.push({ id: 4, name: "Globex", url: "https://globex.example" });
    mailbox([
      env(101, { subject: "Your application" }),
      env(102, { subject: "Your application", fromAddr: "Globex <hr@globex.example>" }),
    ]);

    await syncAccount("user-1", account());

    const [a, b] = mockInserts.map((v) => v.threadKey);
    expect(a).toMatch(/^t-[0-9a-f]{32}$/);
    expect(b).toMatch(/^t-[0-9a-f]{32}$/);
    expect(a).not.toBe(b);
  });

  it("stores the mail unlabelled when no model is configured", async () => {
    mailbox([env(101)]);
    mockClassify.mockResolvedValue({ kind: "no-model" });

    await syncAccount("user-1", account());

    expect(mockInserts[0]).toMatchObject({ category: null, categoryConfidence: null });
  });

  it("classifies a message with no readable text on sender and subject, and stores it", async () => {
    mailbox([env(101)]);
    mockFetchBodies.mockResolvedValue(new Map());

    await syncAccount("user-1", account());

    expect(mockClassify).toHaveBeenCalledWith({ from: "Acme Talent <talent@acme.example>", subject: "Your application 101", body: "" });
    expect(mockInserts).toHaveLength(1);
    expect(mockInserts[0]).toMatchObject({ bodyText: null, snippet: "" });
  });

  it("stores at most 20,000 characters of a long body (Review Focus 4)", async () => {
    mailbox([env(101)]);
    mockFetchBodies.mockResolvedValue(new Map([[101, "x".repeat(300_000)]]));

    await syncAccount("user-1", account());

    expect((mockInserts[0]!.bodyText as string).length).toBe(20_000);
  });

  it("removes NUL characters from the stored text", async () => {
    mailbox([env(101, { subject: "Inter\u0000view" })]);
    mockFetchBodies.mockResolvedValue(new Map([[101, "Hel\u0000lo"]]));

    await syncAccount("user-1", account());

    expect(JSON.stringify(mockInserts[0])).not.toContain("\\u0000");
    expect(mockInserts[0]).toMatchObject({ subject: "Interview", bodyText: "Hello", snippet: "Hello" });
  });

  it("writes a null uid above the int4 range and still moves the watermark to it", async () => {
    mailbox([env(3_000_000_000)]);

    await syncAccount("user-1", account({ lastUid: 2_999_999_999 }));

    expect(mockInserts[0]).toMatchObject({ uid: null });
    expect(savedLastUid()).toBe(3_000_000_000);
  });

  it("orders the companies applied first, then the most recently changed", async () => {
    mailbox([]);

    await syncAccount("user-1", account());

    // Only "applied" and "favorited" rows are selected, and "applied" sorts first.
    expect(mockOrderBy).toEqual([[{ asc: "status" }, { desc: "updated_at" }]]);
  });
});

describe("syncAccount: a stored message may suggest a stage", () => {
  it("asks for a suggestion once for a newly stored row, with its job, id, label and received time", async () => {
    mailbox([env(101)]);
    mockInsertResult = async () => [{ id: 55 }];

    await syncAccount("user-1", account());

    expect(mockSuggest).toHaveBeenCalledTimes(1);
    expect(mockSuggest).toHaveBeenCalledWith("user-1", 3, 55, { category: "rejection", confidence: "high" }, RECEIVED_AT);
  });

  it("passes the sent time when the server gave no received time, as retention does", async () => {
    const sentAt = new Date(Date.now() - 2 * DAY_MS);
    mailbox([env(101, { receivedAt: null, sentAt })]);
    mockInsertResult = async () => [{ id: 55 }];

    await syncAccount("user-1", account());

    expect(mockSuggest).toHaveBeenCalledWith("user-1", 3, 55, { category: "rejection", confidence: "high" }, sentAt);
  });

  it("does not ask for a row the insert skipped as a duplicate", async () => {
    mailbox([env(101)]);
    mockInsertResult = async () => [];

    await syncAccount("user-1", account());

    expect(mockInserts).toHaveLength(1);
    expect(mockSuggest).not.toHaveBeenCalled();
  });
});

describe("syncAccount: mail the cleanup would delete", () => {
  it("skips mail the server received before the retention cutoff: no body, no classifier, no row", async () => {
    const old = new Date(Date.now() - (FIRST_SYNC_LOOKBACK_DAYS + 1) * DAY_MS);
    mailbox([env(101, { receivedAt: old }), env(102)]);

    const r = await syncAccount("user-1", account());

    expect(mockFetchBodies).toHaveBeenCalledWith(CFG, [102], BODY_MAX_BYTES, { deadline: undefined });
    expect(mockClassify).toHaveBeenCalledTimes(1);
    expect(insertedUids()).toEqual([102]);
    expect(r).toEqual({ fetched: 2, stored: 1 });
    expect(savedLastUid()).toBe(102);
  });

  it("still stores mail with no received time, and mail whose Date header alone is old", async () => {
    mailbox([env(101, { receivedAt: null }), env(102, { sentAt: new Date("2020-01-01T00:00:00Z") })]);

    await syncAccount("user-1", account());

    expect(insertedUids()).toEqual([101, 102]);
  });
});

describe("syncAccount: a message without a Message-ID (Review Focus 2)", () => {
  const KEY = /^<no-message-id\.[0-9a-f]{32}@assay\.invalid>$/;

  it("is stored under a key from date, sender and subject that survives a UIDVALIDITY reset", async () => {
    mailbox([env(101, { messageId: null, subject: "Interview" })]);
    await syncAccount("user-1", account());
    const first = mockInserts[0]!.messageId as string;
    expect(first).toMatch(KEY);

    mockInserts.length = 0;
    mailbox([env(5, { messageId: null, subject: "Interview" })], "2");
    await syncAccount("user-1", account());
    expect(mockInserts[0]!.messageId).toBe(first);
  });

  it("keys a message with no date too", async () => {
    mailbox([env(101, { messageId: null, sentAt: null })]);
    await syncAccount("user-1", account());
    expect(mockInserts[0]!.messageId).toMatch(KEY);
  });

  it("keys its thread from the stored fallback id, so a reply to it joins that thread", async () => {
    mailbox([env(101, { messageId: null, references: [], inReplyTo: null })]);
    await syncAccount("user-1", account());
    const row = mockInserts[0]!;
    expect(row.threadKey).toBe(threadKeyOf({ messageId: row.messageId as string, inReplyTo: null, references: [] }));
  });
});

describe("syncAccount: the watermark", () => {
  it("restarts from the new UIDVALIDITY (Review Focus 1)", async () => {
    mailbox([env(5)], "2");

    await syncAccount("user-1", account({ uidValidity: "1", lastUid: 100 }));

    expect(mockFetchEnvelopes).toHaveBeenCalledWith(CFG, { uidValidity: "1", lastUid: 100 }, ENVELOPES_PER_RUN, { deadline: undefined });
    expect(watermarkWrites().at(-1)!.set).toMatchObject({ uidValidity: "2", lastUid: 5 });
  });

  it("guards every watermark write so an overlapping run cannot move it back", async () => {
    mailbox(range(101, 25).map((u) => env(u)));

    await syncAccount("user-1", account());

    expect(watermarkWrites().length).toBeGreaterThanOrEqual(3);
    for (const w of watermarkWrites()) expect(guarded(w.where)).toBe(true);
  });

  it("saves after each chunk of 10, so a run killed mid-walk resumes after the last chunk (Review Focus 7)", async () => {
    mailbox(range(101, 25).map((u) => env(u)));

    await syncAccount("user-1", account());

    expect(mockFetchBodies.mock.calls.map((c) => (c[1] as number[]).length)).toEqual([10, 10, 5]);
    expect(watermarkWrites().map((w) => w.set.lastUid)).toEqual(expect.arrayContaining([110, 120, 125]));
    expect(watermarkWrites().findIndex((w) => w.set.lastUid === 110)).toBeLessThan(
      watermarkWrites().findIndex((w) => w.set.lastUid === 120),
    );
  });

  it("keeps the saved chunks when a later body fetch fails", async () => {
    mailbox(range(101, 25).map((u) => env(u)));
    mockFetchBodies
      .mockImplementationOnce(async (_c: unknown, uids: number[]) => new Map(uids.map((u) => [u, "b"])))
      .mockImplementationOnce(async (_c: unknown, uids: number[]) => new Map(uids.map((u) => [u, "b"])))
      .mockRejectedValueOnce(new Error("ETIMEDOUT"));

    await syncAccount("user-1", account());

    expect(savedLastUid()).toBe(120);
  });

  it("does nothing once the deadline has passed", async () => {
    mailbox([env(101)]);

    await syncAccount("user-1", account(), { deadline: Date.now() - 1 });

    expect(mockFetchBodies).not.toHaveBeenCalled();
    expect(mockClassify).not.toHaveBeenCalled();
    expect(mockInserts).toHaveLength(0);
    expect(watermarkWrites().every((w) => w.set.lastUid === 100)).toBe(true);
    expect(statusWrite().set).toMatchObject({ status: "connected" });
  });

  it("stops at the chunk boundary when the deadline passes during the walk", async () => {
    mailbox(range(101, 25).map((u) => env(u)));
    let now = 1_000;
    const clock = jest.spyOn(Date, "now").mockImplementation(() => now);
    mockClassify.mockImplementation(async () => {
      if (mockClassify.mock.calls.length === 10) now = 5_000;
      return labelled("rejection");
    });

    try {
      await syncAccount("user-1", account(), { deadline: 2_000 });
    } finally {
      clock.mockRestore();
    }

    expect(mockFetchBodies).toHaveBeenCalledTimes(1);
    expect(savedLastUid()).toBe(110);
  });
});

describe("syncAccount: the IMAP connection closed at the deadline", () => {
  // withInbox closes the connection at the same deadline the walk uses (mail.ts).
  const closeAfterTwoChunks = (onThird: () => void) =>
    mockFetchBodies
      .mockImplementationOnce(async (_c: unknown, uids: number[]) => new Map(uids.map((u) => [u, "b"])))
      .mockImplementationOnce(async (_c: unknown, uids: number[]) => new Map(uids.map((u) => [u, "b"])))
      .mockImplementationOnce(async () => {
        onThird();
        throw Object.assign(new Error("Unexpected close"), { code: "ClosedAfterConnectTLS" });
      });

  it("after the deadline is a deadline stop: real counts, no error, connected with no lastError", async () => {
    mailbox(range(101, 25).map((u) => env(u)));
    let now = 1_000;
    const clock = jest.spyOn(Date, "now").mockImplementation(() => now);
    closeAfterTwoChunks(() => (now = 5_000));

    let r;
    try {
      r = await syncAccount("user-1", account(), { deadline: 2_000 });
    } finally {
      clock.mockRestore();
    }

    expect(r).toEqual({ fetched: 25, stored: 20 });
    expect(savedLastUid()).toBe(120);
    expect(statusWrite().set).toMatchObject({ status: "connected", lastError: null });
    expect(statusWrite().set).toHaveProperty("lastSyncedAt");
  });

  it("a header fetch that fails after the deadline stays a failure, so a slow mailbox is not shown as synced", async () => {
    let now = 1_000;
    const clock = jest.spyOn(Date, "now").mockImplementation(() => now);
    mockFetchEnvelopes.mockImplementationOnce(async () => {
      now = 5_000;
      throw Object.assign(new Error("Unexpected close"), { code: "ClosedAfterConnectTLS" });
    });

    let r;
    try {
      r = await syncAccount("user-1", account(), { deadline: 2_000 });
    } finally {
      clock.mockRestore();
    }

    expect(r).toEqual({ fetched: 0, stored: 0, error: "Error" });
    expect(statusWrites()).toHaveLength(0);
    expect(mockUpdates.at(-1)!.set).toMatchObject({ lastError: "Assay could not reach your mail server. It will try again on the next sync." });
  });

  it("before the deadline stays a failure: the catch-all lastError and no status write", async () => {
    mailbox(range(101, 25).map((u) => env(u)));
    closeAfterTwoChunks(() => undefined);

    const r = await syncAccount("user-1", account(), { deadline: Date.now() + 60_000 });

    expect(r).toEqual({ fetched: 0, stored: 0, error: "Error" });
    expect(savedLastUid()).toBe(120);
    expect(statusWrites()).toHaveLength(0);
    expect(mockUpdates.at(-1)!.set).toMatchObject({ lastError: "Assay could not reach your mail server. It will try again on the next sync." });
  });
});

describe("syncAccount: the classifier fails (Review Focus 3)", () => {
  it("stops before a message the model could not be reached for, and keeps the account connected", async () => {
    mailbox([env(101), env(102), env(103)]);
    mockClassify.mockResolvedValueOnce(labelled("rejection")).mockResolvedValueOnce(failed("error"));

    const r = await syncAccount("user-1", account());

    expect(mockClassify).toHaveBeenCalledTimes(2);
    expect(insertedUids()).toEqual([101]);
    expect(savedLastUid()).toBe(101);
    expect(r.error).toBe("classifier unavailable");
    expect(statusWrite().set).toMatchObject({ status: "connected", lastError: LABEL_ERROR });
    expect(statusWrite().set).not.toHaveProperty("labelFailures");

    // The next run gets past it and clears the message.
    mockUpdates.length = 0;
    mailbox([env(102), env(103)]);
    mockClassify.mockResolvedValue(labelled("rejection"));
    await syncAccount("user-1", account({ lastUid: 101 }));
    expect(statusWrite().set).toMatchObject({ status: "connected", lastError: null });
  });

  it("never counts an outage toward a skip", async () => {
    mailbox([env(101), env(102)]);
    mockClassify.mockResolvedValue(failed("error"));

    await syncAccount("user-1", account({ labelFailures: 2 }));

    expect(mockClassify).toHaveBeenCalledTimes(1);
    expect(mockInserts).toHaveLength(0);
    expect(savedLastUid()).toBe(100);
    expect(mockUpdates.some((u) => "labelFailures" in u.set)).toBe(false);
  });

  it.each([
    [null, 1],
    [1, 2],
  ])("counts an unparseable reply on the first message: %p stored, %p written", async (stored, written) => {
    mailbox([env(101), env(102)]);
    mockClassify.mockResolvedValue(failed("unparseable"));

    const r = await syncAccount("user-1", account({ labelFailures: stored }));

    expect(r.error).toBe("classifier unavailable");
    expect(mockInserts).toHaveLength(0);
    expect(savedLastUid()).toBe(100);
    // The watermark did not move, so the guarded write changes nothing: the count rides on the status write.
    expect(statusWrite().set).toMatchObject({ labelFailures: written, status: "connected", lastError: LABEL_ERROR });
    expect(JSON.stringify(statusWrite().where)).not.toContain("last_uid");
    expect(watermarkWrites().some((w) => "labelFailures" in w.set)).toBe(false);
  });

  it("skips the message on the third unparseable run in a row, logging no email text", async () => {
    mailbox([env(101), env(102)]);
    mockClassify.mockResolvedValueOnce(failed("unparseable")).mockResolvedValueOnce(labelled("rejection"));

    await syncAccount("user-1", account({ labelFailures: 2 }));

    expect(insertedUids()).toEqual([102]);
    expect(savedLastUid()).toBe(102);
    expect(watermarkWrites().at(-1)!.set).toMatchObject({ labelFailures: 0 });
    expect(statusWrite().set).toMatchObject({ lastError: null });
    expect(statusWrite().set).not.toHaveProperty("labelFailures");
    const logs = logArgs(warn, error);
    expect(logs).toContain("[inbox-sync] account 7 uid 101: skipped after 3 unparseable replies");
    expect(logs.join("\n")).not.toMatch(/acme\.example|Your application/);
  });

  it("restarts the count when the stuck message is a new one", async () => {
    mailbox([env(101), env(102)]);
    mockClassify.mockResolvedValueOnce(labelled("rejection")).mockResolvedValueOnce(failed("unparseable"));

    await syncAccount("user-1", account({ labelFailures: 2 }));

    expect(insertedUids()).toEqual([101]);
    expect(savedLastUid()).toBe(101);
    expect(statusWrite().set).toMatchObject({ labelFailures: 1 });
  });

  it("does not skip when the mailbox's UIDVALIDITY changed", async () => {
    mailbox([env(5)], "2");
    mockClassify.mockResolvedValue(failed("unparseable"));

    await syncAccount("user-1", account({ labelFailures: 2 }));

    expect(mockInserts).toHaveLength(0);
    expect(statusWrite().set).toMatchObject({ labelFailures: 1 });
  });
});

describe("syncAccount: a failed insert", () => {
  // Data errors (class 22 or 23) and size limits (class 54, a Message-ID too long for its index):
  // that row fails on every run, so skipping it is the only way the mailbox moves on.
  it.each(["22021", "23502", "54000"])("skips that message on SQLSTATE %s, keeps walking, and logs no email text", async (code) => {
    const SECRET_SUBJECT = "Offer for Jane Doe";
    const SECRET_BODY = "Salary 250k, start Monday";
    mailbox([env(101), env(102, { subject: SECRET_SUBJECT }), env(103)]);
    mockFetchBodies.mockResolvedValue(new Map([[102, SECRET_BODY]]));
    mockInsertResult = async (v) => {
      if (v.uid === 102) {
        throw Object.assign(new Error(`Failed query: insert params: ${SECRET_SUBJECT},${SECRET_BODY}`), {
          name: "DrizzleQueryError",
          cause: { code },
        });
      }
      return [{ id: 1 }];
    };

    const r = await syncAccount("user-1", account());

    expect(insertedUids()).toEqual([101, 102, 103]);
    expect(r.stored).toBe(2);
    expect(savedLastUid()).toBe(103);
    const logs = logArgs(warn, error);
    expect(logs).toContain(`[inbox-sync] account 7 uid 102: ${code}`);
    expect(logs.join("\n")).not.toContain(SECRET_SUBJECT);
    expect(logs.join("\n")).not.toContain(SECRET_BODY);
  });

  it.each([
    ["a statement timeout", { name: "DrizzleQueryError", cause: { code: "57014" } }, "57014"],
    ["a dropped connection", { name: "DrizzleQueryError", cause: { code: "CONNECTION_CLOSED" } }, "CONNECTION_CLOSED"],
    ["an error with no code", { name: "Error" }, "Error"],
  ])("ends the run on %s, and the next run retries that chunk", async (_name, props, code) => {
    mailbox(range(101, 15).map((u) => env(u)));
    mockInsertResult = async (v) => {
      if (v.uid === 112) throw Object.assign(new Error("Failed query: insert params: secret"), props);
      return [{ id: 1 }];
    };

    const r = await syncAccount("user-1", account());

    expect(insertedUids()).toEqual(range(101, 12));
    expect(savedLastUid()).toBe(110);
    expect(r).toEqual({ fetched: 0, stored: 0, error: code });
    expect(mockUpdates.at(-1)!.set).toMatchObject({ lastError: expect.stringContaining("could not reach") });
  });
});

describe("syncAccount: errors and early returns", () => {
  it("writes updatedAt before anything else, so a run killed mid-way still goes to the back of the cron order", async () => {
    let writesBeforeConfig: string[][] = [];
    (resolveMailConfig as jest.Mock).mockImplementation(async () => {
      writesBeforeConfig = mockUpdates.map((u) => Object.keys(u.set));
      return CFG;
    });
    mailbox([env(101)]);

    await syncAccount("user-1", account());

    expect(writesBeforeConfig).toEqual([["updatedAt"]]);
  });

  it("bounds both IMAP calls by the run's deadline", async () => {
    mailbox([env(101)]);
    const deadline = Date.now() + 60_000;

    await syncAccount("user-1", account(), { deadline });

    expect(mockFetchEnvelopes.mock.calls[0]![3]).toEqual({ deadline });
    expect(mockFetchBodies.mock.calls[0]![3]).toEqual({ deadline });
  });

  it("parks the account when the mailbox refuses the sign-in", async () => {
    mockFetchEnvelopes.mockRejectedValue(Object.assign(new Error("Authentication failed"), { authenticationFailed: true }));

    await syncAccount("user-1", account());

    expect(statusWrite().set).toMatchObject({
      status: "error",
      lastError: "Mailbox sign-in failed. Check your app password, then reconnect.",
    });
  });

  it("leaves the account connected after a timeout (Review Focus 5)", async () => {
    mockFetchEnvelopes.mockRejectedValue(new Error("ETIMEDOUT"));

    const r = await syncAccount("user-1", account());

    expect(r).toMatchObject({ fetched: 0, stored: 0 });
    expect(mockUpdates.map((u) => Object.keys(u.set).sort())).toEqual([["updatedAt"], ["lastError", "updatedAt"]]);
  });

  it("writes updatedAt when encryption is not configured", async () => {
    (resolveMailConfig as jest.Mock).mockResolvedValue(null);

    const r = await syncAccount("user-1", account());

    expect(r.error).toBe("encryption not configured");
    expect(mockUpdates.map((u) => Object.keys(u.set))).toEqual([["updatedAt"]]);
  });

  it("writes updatedAt when the host check fails for now", async () => {
    (resolveMailConfig as jest.Mock).mockRejectedValue(new MailHostRefusedError("DNS timed out", true));

    const r = await syncAccount("user-1", account());

    expect(r.refusal).toEqual({ message: "DNS timed out", transient: true });
    expect(mockUpdates.map((u) => Object.keys(u.set))).toEqual([["updatedAt"]]);
  });

  it("writes updatedAt when the connect-time host check fails for now", async () => {
    mockFetchEnvelopes.mockRejectedValue(new MailHostRefusedError("DNS timed out", true));

    await syncAccount("user-1", account());

    expect(mockUpdates.map((u) => Object.keys(u.set))).toEqual([["updatedAt"]]);
  });
});
