/**
 * The Inbox sync reads only the headers of new mail (by UID, above a watermark) and then
 * downloads capped bodies for the UIDs it picks. Every IMAP call addresses messages by UID.
 */
jest.mock("node:dns", () => ({
  promises: { lookup: jest.fn(async () => [{ address: "93.184.216.34", family: 4 }]) },
}));

interface FakeMessage {
  uid: number;
  envelope?: Record<string, unknown>;
  internalDate?: Date;
  headers?: Buffer;
  source?: Buffer;
}

const mockImap = {
  uidValidity: 7n,
  searchResult: [] as number[] | false,
  messages: new Map<number, FakeMessage>(),
  // A FETCH naming one of these UIDs yields the messages before it, then fails with its error.
  fetchErrors: new Map<number, Error>(),
  // A FETCH yields no row for these UIDs and no error, as imapflow does after a throttle.
  silent: new Set<number>(),
  // When set, each FETCH first logs imapflow's throttle retry warning to the client's logger.
  throttleLog: false,
  searchCalls: [] as unknown[][],
  fetchCalls: [] as unknown[][],
  connect: jest.fn(async () => undefined),
  getMailboxLock: jest.fn(),
  release: jest.fn(),
  logout: jest.fn(async () => undefined),
  close: jest.fn(),
};

jest.mock("imapflow", () => ({
  ImapFlow: jest.fn().mockImplementation((options: { logger?: unknown }) => ({
    get mailbox() {
      return { uidValidity: mockImap.uidValidity };
    },
    connect: () => mockImap.connect(),
    getMailboxLock: (path: string) => mockImap.getMailboxLock(path),
    logout: () => mockImap.logout(),
    close: () => mockImap.close(),
    search: async (...args: unknown[]) => {
      mockImap.searchCalls.push(args);
      return mockImap.searchResult;
    },
    fetch: async function* (...args: unknown[]) {
      mockImap.fetchCalls.push(args);
      const logger = options.logger as { warn?: (e: object) => void } | false | undefined;
      if (mockImap.throttleLog && logger) logger.warn?.({ msg: "Retrying throttled request with exponential backoff" });
      for (const uid of args[0] as number[]) {
        const err = mockImap.fetchErrors.get(uid);
        if (err) throw err;
        if (mockImap.silent.has(uid)) continue;
        yield mockImap.messages.get(uid) ?? { uid, envelope: {} };
      }
    },
  })),
}));

jest.mock("mailparser", () => {
  const actual = jest.requireActual("mailparser");
  return { simpleParser: jest.fn((src: Buffer) => actual.simpleParser(src)) };
});

import { simpleParser } from "mailparser";
import { fetchNewEnvelopes, fetchTextBodies, type MailConfig } from "../mail";

const cfg: MailConfig = {
  email: "me@example.com",
  username: "me@example.com",
  password: "app-password",
  imapHost: "imap.example.com",
  imapPort: 993,
  imapSecure: true,
  smtpHost: "smtp.example.com",
  smtpPort: 587,
  smtpSecure: false,
};

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const DAY_MS = 24 * 60 * 60 * 1000;

beforeEach(() => {
  mockImap.uidValidity = 7n;
  mockImap.searchResult = [];
  mockImap.messages.clear();
  mockImap.fetchErrors.clear();
  mockImap.silent.clear();
  mockImap.throttleLog = false;
  mockImap.searchCalls.length = 0;
  mockImap.fetchCalls.length = 0;
  mockImap.connect.mockReset().mockResolvedValue(undefined);
  mockImap.release.mockReset();
  mockImap.getMailboxLock.mockReset().mockResolvedValue({ path: "INBOX", release: mockImap.release });
  mockImap.logout.mockReset().mockResolvedValue(undefined);
  mockImap.close.mockReset();
});

describe("fetchNewEnvelopes: which UIDs", () => {
  it("first sync searches the last 180 days and fetches the newest `max`, ascending", async () => {
    mockImap.searchResult = range(1, 700).reverse();
    const res = await fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500);
    const [query] = mockImap.searchCalls[0] as [{ since: Date }];
    expect(Object.keys(query)).toEqual(["since"]);
    expect(Math.abs(query.since.getTime() - (Date.now() - 180 * DAY_MS))).toBeLessThan(60_000);
    expect(mockImap.fetchCalls[0]![0]).toEqual(range(201, 700));
    expect(res.envelopes.map((e) => e.uid)).toEqual(range(201, 700));
    expect(res.uidValidity).toBe("7");
  });

  it("later sync searches above the watermark and walks the lowest `max` first", async () => {
    mockImap.searchResult = range(42, 741);
    const res = await fetchNewEnvelopes(cfg, { uidValidity: "7", lastUid: 41 }, 500);
    expect(mockImap.searchCalls[0]![0]).toEqual({ uid: "42:*" });
    expect(mockImap.fetchCalls[0]![0]).toEqual(range(42, 541));
    expect(res.envelopes.map((e) => e.uid)).toEqual(range(42, 541));
  });

  it("a server answering `42:*` with the last message (41) gives no envelopes", async () => {
    mockImap.searchResult = [41];
    const res = await fetchNewEnvelopes(cfg, { uidValidity: "7", lastUid: 41 }, 500);
    expect(res.envelopes).toEqual([]);
  });

  it("a changed UIDVALIDITY restarts as a first sync and returns the new value", async () => {
    mockImap.uidValidity = 9n;
    mockImap.searchResult = [3, 4];
    const res = await fetchNewEnvelopes(cfg, { uidValidity: "7", lastUid: 41 }, 500);
    expect(mockImap.searchCalls[0]![0]).toHaveProperty("since");
    expect(res.uidValidity).toBe("9");
    expect(res.envelopes.map((e) => e.uid)).toEqual([3, 4]);
  });

  it("a search answering false gives no envelopes", async () => {
    mockImap.searchResult = false;
    const res = await fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500);
    expect(res.envelopes).toEqual([]);
  });

  it("fetches headers only, and every search and fetch addresses by UID", async () => {
    mockImap.searchResult = [5];
    await fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500);
    mockImap.messages.set(5, { uid: 5, source: Buffer.from("Subject: x\r\n\r\nhi") });
    await fetchTextBodies(cfg, [5], 1000);
    const [, query] = mockImap.fetchCalls[0] as [unknown, Record<string, unknown>];
    expect(query).toMatchObject({ envelope: true, headers: ["references"] });
    expect(query).not.toHaveProperty("source");
    expect(query).not.toHaveProperty("bodyParts");
    for (const call of [...mockImap.searchCalls, ...mockImap.fetchCalls]) {
      expect(call[call.length - 1]).toEqual({ uid: true });
    }
    expect(mockImap.fetchCalls).toHaveLength(2);
  });
});

describe("fetchNewEnvelopes: field mapping", () => {
  it("maps addresses, a folded References header and the internalDate fallback", async () => {
    const internalDate = new Date("2026-12-01T10:00:00Z");
    mockImap.searchResult = [8];
    mockImap.messages.set(8, {
      uid: 8,
      internalDate,
      envelope: {
        messageId: "<m1@acme.com>",
        inReplyTo: "<m0@me.com>",
        subject: "Your application",
        from: [{ name: "Ada Recruiter", address: "ada@acme.com" }],
        to: [{ address: "me@example.com" }, { name: "Bo", address: "bo@example.com" }],
      },
      headers: Buffer.from("References: <a@x.com>\r\n <b@x.com>\r\n\t<c@x.com>\r\n\r\n"),
    });
    const { envelopes } = await fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500);
    expect(envelopes).toEqual([
      {
        uid: 8,
        messageId: "<m1@acme.com>",
        inReplyTo: "<m0@me.com>",
        references: ["<a@x.com>", "<b@x.com>", "<c@x.com>"],
        fromAddr: "Ada Recruiter <ada@acme.com>",
        replyTo: null,
        toAddrs: "me@example.com, Bo <bo@example.com>",
        subject: "Your application",
        sentAt: internalDate,
        receivedAt: internalDate,
      },
    ]);
  });

  it.each([[""], ["  "]])("an empty Message-ID (%j) maps to null, so the sync keys it by its fallback", async (messageId) => {
    mockImap.searchResult = [13];
    mockImap.messages.set(13, { uid: 13, envelope: { messageId } });
    const { envelopes } = await fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500);
    expect(envelopes[0]!.messageId).toBeNull();
  });

  it("a missing References header gives an empty list", async () => {
    mockImap.searchResult = [9];
    mockImap.messages.set(9, { uid: 9, envelope: { date: new Date("2026-12-02T00:00:00Z") } });
    const { envelopes } = await fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500);
    expect(envelopes[0]).toMatchObject({ references: [], sentAt: new Date("2026-12-02T00:00:00Z") });
  });
});

describe("fetchNewEnvelopes: unparseable dates", () => {
  // imapflow stores the raw string when a date header or INTERNALDATE does not parse.
  it("a garbage envelope date falls back to internalDate", async () => {
    const internalDate = new Date("2026-12-03T00:00:00Z");
    mockImap.searchResult = [10];
    mockImap.messages.set(10, { uid: 10, internalDate, envelope: { date: "not a date" } });
    const { envelopes } = await fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500);
    expect(envelopes[0]!.sentAt).toEqual(internalDate);
  });

  it("receivedAt is the server's INTERNALDATE, never the sender's Date header", async () => {
    const internalDate = new Date("2026-12-04T00:00:00Z");
    mockImap.searchResult = [12];
    mockImap.messages.set(12, { uid: 12, internalDate, envelope: { date: new Date("2020-01-01T00:00:00Z") } });
    const { envelopes } = await fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500);
    expect(envelopes[0]).toMatchObject({ sentAt: new Date("2020-01-01T00:00:00Z"), receivedAt: internalDate });
  });

  it("garbage in both gives a null sentAt", async () => {
    mockImap.searchResult = [11];
    mockImap.messages.set(11, {
      uid: 11,
      internalDate: "garbage" as unknown as Date,
      envelope: { date: "not a date" },
    });
    const { envelopes } = await fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500);
    expect(envelopes[0]!.sentAt).toBeNull();
    expect(envelopes[0]!.receivedAt).toBeNull();
  });
});

describe("fetchTextBodies", () => {
  const html = Buffer.from("Content-Type: text/html; charset=utf-8\r\n\r\n<p>Hello <b>there</b></p>");
  const cutAttachment = Buffer.from(
    [
      'Content-Type: multipart/mixed; boundary="b1"',
      "",
      "--b1",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "We would like to interview you.",
      "--b1",
      "Content-Type: application/pdf",
      "Content-Transfer-Encoding: base64",
      'Content-Disposition: attachment; filename="cv.pdf"',
      "",
      "JVBERi0xLjQKJcfsj6IKNSAwIG9iago8PC9MZW5ndGggNiAwIFIvRmlsdGVyIC9GbGF0ZURlY29k",
    ].join("\r\n"),
  );

  it("requests a capped source and returns plain text per UID", async () => {
    mockImap.messages.set(1, { uid: 1, source: html });
    mockImap.messages.set(2, { uid: 2, source: cutAttachment });
    const bodies = await fetchTextBodies(cfg, [1, 2], 262_144);
    const [uids, query] = mockImap.fetchCalls[0] as [number[], { source: { maxLength: number } }];
    expect(uids).toEqual([1, 2]);
    expect(query.source.maxLength).toBe(262_144);
    expect(bodies.get(1)).toMatch(/Hello\s+(THERE|there)/);
    expect(bodies.get(1)).not.toMatch(/</);
    expect(bodies.get(2)).toContain("We would like to interview you.");
  });

  // mailparser leaves `text` unset when a multipart message's only body part is HTML.
  it.each([
    ["multipart/alternative", "alternative"],
    ["multipart/related", "related"],
  ])("converts the HTML of a %s message with no text part", async (_name, subtype) => {
    const src = [
      `Content-Type: multipart/${subtype}; boundary="b1"`,
      "",
      "--b1",
      "Content-Type: text/html; charset=utf-8",
      "",
      "<p>We would like to <b>interview</b> you.</p>",
      "--b1--",
    ].join("\r\n");
    mockImap.messages.set(1, { uid: 1, source: Buffer.from(src) });
    const bodies = await fetchTextBodies(cfg, [1], 1000);
    expect(bodies.get(1)).toMatch(/We would like to (INTERVIEW|interview) you\./);
    expect(bodies.get(1)).not.toMatch(/</);
  });

  it("cuts the text to maxBytes characters", async () => {
    mockImap.messages.set(1, { uid: 1, source: Buffer.from("Subject: x\r\n\r\nabcdefghij") });
    const bodies = await fetchTextBodies(cfg, [1], 4);
    expect(bodies.get(1)).toBe("abcd");
  });

  it("leaves out a source that fails to parse", async () => {
    mockImap.messages.set(1, { uid: 1, source: Buffer.from("broken") });
    mockImap.messages.set(2, { uid: 2, source: html });
    (simpleParser as jest.Mock).mockRejectedValueOnce(new Error("parse failed"));
    const bodies = await fetchTextBodies(cfg, [1, 2], 1000);
    expect([...bodies.keys()]).toEqual([2]);
  });

  // imapflow rejects a FETCH the server answers NO or BAD (a message it cannot serve), so one such
  // message would fail the chunk on every run and hold the mailbox.
  const refused = (status: "NO" | "BAD") => Object.assign(new Error("Command failed"), { responseStatus: status });

  it.each(["NO", "BAD"] as const)("a chunk the server answers %s is read one message at a time, leaving out the refused one", async (status) => {
    for (const uid of [1, 2, 3]) mockImap.messages.set(uid, { uid, source: Buffer.from(`Subject: x\r\n\nbody ${uid}`) });
    mockImap.fetchErrors.set(2, refused(status));
    const bodies = await fetchTextBodies(cfg, [1, 2, 3], 1000);
    expect([...bodies.entries()]).toEqual([
      [1, "body 1"],
      [3, "body 3"],
    ]);
    expect(mockImap.fetchCalls.map((c) => c[0])).toEqual([[1, 2, 3], [2], [3]]);
  });

  it("a connection error during the fetch still fails the call", async () => {
    mockImap.messages.set(1, { uid: 1, source: html });
    const closed = Object.assign(new Error("Connection closed"), { code: "EConnectionClosed" });
    mockImap.fetchErrors.set(1, closed);
    await expect(fetchTextBodies(cfg, [1, 2], 1000)).rejects.toBe(closed);
    expect(mockImap.fetchCalls).toHaveLength(1);
  });

  // imapflow 1.7.8 retries a throttled FETCH, then returns with no rows and no error; reading that
  // as "no body" would classify the chunk on headers and pass the watermark for good.
  it("a UID left out after a logged throttle fails the call", async () => {
    mockImap.messages.set(1, { uid: 1, source: html });
    mockImap.silent.add(2);
    mockImap.throttleLog = true;
    await expect(fetchTextBodies(cfg, [1, 2], 1000)).rejects.toMatchObject({ name: "MailFetchThrottled" });
  });

  // A server that always leaves a message out with no throttle would otherwise hold the mailbox.
  it("a UID left out without a throttle is left out of the map, and the count is logged", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    mockImap.messages.set(1, { uid: 1, source: html });
    mockImap.silent.add(2);
    const bodies = await fetchTextBodies(cfg, [1, 2], 1000);
    expect([...bodies.keys()]).toEqual([1]);
    expect(warn).toHaveBeenCalledWith("[mail] body fetch: 1 message(s) not returned");
    warn.mockRestore();
  });

  it("a chunk answered NO, then a single read that returns no row, resolves without it", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    for (const uid of [1, 2, 3]) mockImap.messages.set(uid, { uid, source: Buffer.from(`Subject: x\r\n\nbody ${uid}`) });
    mockImap.fetchErrors.set(2, refused("NO"));
    mockImap.silent.add(3);
    const bodies = await fetchTextBodies(cfg, [1, 2, 3], 1000);
    expect([...bodies.entries()]).toEqual([[1, "body 1"]]);
    expect(mockImap.fetchCalls.map((c) => c[0])).toEqual([[1, 2, 3], [2], [3]]);
    warn.mockRestore();
  });

  it("a BAD that says it is throttled, with no ETHROTTLE code, is not a refusal", async () => {
    const bad = Object.assign(new Error("Command failed"), { responseStatus: "BAD", responseText: "Request is throttled" });
    mockImap.fetchErrors.set(1, bad);
    await expect(fetchTextBodies(cfg, [1, 2], 1000)).rejects.toBe(bad);
    expect(mockImap.fetchCalls).toHaveLength(1);
  });

  it("a throttle error fails the call without a one-by-one retry", async () => {
    const throttled = Object.assign(new Error("Throttled"), { code: "ETHROTTLE", responseStatus: "NO" });
    mockImap.fetchErrors.set(1, throttled);
    await expect(fetchTextBodies(cfg, [1, 2], 1000)).rejects.toBe(throttled);
    expect(mockImap.fetchCalls).toHaveLength(1);
  });

  it("a row with no source counts as answered", async () => {
    mockImap.messages.set(1, { uid: 1 });
    mockImap.messages.set(2, { uid: 2, source: html });
    const bodies = await fetchTextBodies(cfg, [1, 2], 1000);
    expect([...bodies.keys()]).toEqual([2]);
  });

  it("an empty UID list returns an empty map without connecting", async () => {
    const bodies = await fetchTextBodies(cfg, [], 1000);
    expect(bodies.size).toBe(0);
    expect(mockImap.connect).not.toHaveBeenCalled();
  });
});

describe("connection handling", () => {
  it.each([
    ["fetchNewEnvelopes", () => fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500)],
    ["fetchTextBodies", () => fetchTextBodies(cfg, [1], 1000)],
  ])("%s: a failed connect propagates and still logs out", async (_name, run) => {
    const err = Object.assign(new Error("Command failed"), { authenticationFailed: true });
    mockImap.connect.mockRejectedValue(err);
    await expect(run()).rejects.toBe(err);
    expect(mockImap.logout).toHaveBeenCalled();
    expect(mockImap.release).not.toHaveBeenCalled();
  });

  it.each([
    ["fetchNewEnvelopes", () => fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500)],
    ["fetchTextBodies", () => fetchTextBodies(cfg, [1], 1000)],
  ])("%s: a failed mailbox lock logs out and releases nothing", async (_name, run) => {
    mockImap.getMailboxLock.mockRejectedValue(new Error("no INBOX"));
    await expect(run()).rejects.toThrow("no INBOX");
    expect(mockImap.logout).toHaveBeenCalled();
    expect(mockImap.release).not.toHaveBeenCalled();
  });

  it("a successful run releases the lock and logs out", async () => {
    mockImap.searchResult = [1];
    await fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500);
    expect(mockImap.release).toHaveBeenCalledTimes(1);
    expect(mockImap.logout).toHaveBeenCalledTimes(1);
  });
});

describe("the run's deadline", () => {
  afterEach(() => jest.useRealTimers());

  it.each([
    ["fetchNewEnvelopes", (deadline: number) => fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500, { deadline })],
    ["fetchTextBodies", (deadline: number) => fetchTextBodies(cfg, [1], 1000, { deadline })],
  ])("%s: a server that never answers is closed at the deadline", async (_name, run) => {
    jest.useFakeTimers();
    // imapflow's close() rejects a pending connect with "Unexpected close".
    let hangUp: (err: Error) => void = () => undefined;
    mockImap.connect.mockImplementation(() => new Promise((_resolve, reject) => (hangUp = reject)));
    mockImap.close.mockImplementation(() => hangUp(new Error("Unexpected close")));

    const settled = run(Date.now() + 5_000).then(
      () => "resolved",
      (err: Error) => err.message,
    );
    await jest.advanceTimersByTimeAsync(4_999);
    expect(mockImap.close).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(mockImap.close).toHaveBeenCalledTimes(1);
    await expect(settled).resolves.toBe("Unexpected close");
  });

  it.each([
    ["with a deadline", 60_000 as number | undefined, 5_000],
    ["without a deadline", undefined, 5_000],
    ["with a deadline sooner than the logout limit", 1_000, 1_000],
  ])("a server that stalls on LOGOUT is closed %s, and the call still returns", async (_name, inMs, closesAfter) => {
    jest.useFakeTimers();
    // The work ends at once; LOGOUT never answers until close() fails it.
    let hangUp: (err: Error) => void = () => undefined;
    mockImap.logout.mockImplementation(() => new Promise((_resolve, reject) => (hangUp = reject)));
    mockImap.close.mockImplementation(() => hangUp(new Error("Connection not available")));
    mockImap.searchResult = [1];

    const settled = fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500, {
      deadline: inMs === undefined ? undefined : Date.now() + inMs,
    }).then((r) => r.envelopes.map((e) => e.uid));
    await jest.advanceTimersByTimeAsync(closesAfter - 1);
    expect(mockImap.close).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(mockImap.close).toHaveBeenCalled();
    await expect(settled).resolves.toEqual([1]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it("a run that ends in time leaves no timer behind", async () => {
    jest.useFakeTimers();
    mockImap.searchResult = [1];
    await fetchNewEnvelopes(cfg, { uidValidity: null, lastUid: null }, 500, { deadline: Date.now() + 5_000 });
    expect(jest.getTimerCount()).toBe(0);
    expect(mockImap.close).not.toHaveBeenCalled();
  });
});
