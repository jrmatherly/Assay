/**
 * syncAccount stores lastError, which GET /api/inbox/account returns to the client:
 * it must never carry the driver's text (addresses, ports, server banners).
 */
const mockSet = jest.fn();
jest.mock("@ever-hust/db", () => {
  const rows: unknown[] = [];
  // The companies query: every builder call returns the chain, awaiting it gives no rows.
  const select = (): unknown => {
    const p: unknown = new Proxy(function () {}, {
      get: (_t, prop) => (prop === "then" ? (res: (v: unknown) => unknown) => res(rows) : () => p),
    });
    return p;
  };
  return {
    db: {
      select,
      update: () => ({
        set: (values: Record<string, unknown>) => {
          mockSet(values);
          return { where: async () => undefined };
        },
      }),
    },
    emailAccounts: {},
    emailMessages: {},
    userJobs: {},
    jobs: {},
  };
});
jest.mock("@ever-hust/ai", () => ({ classifyInboxEmail: jest.fn() }));
jest.mock("../application-pipeline", () => ({ suggestStageFromEmail: jest.fn() }));
const mockResolve = jest.fn(async () => ({ imapHost: "imap.example.com" }) as unknown);
jest.mock("../inbox", () => ({
  resolveMailConfig: () => mockResolve(),
  MAILBOX_SECRET_UNREADABLE: jest.requireActual("../inbox").MAILBOX_SECRET_UNREADABLE,
}));
const mockFetchEnvelopes = jest.fn();
jest.mock("../mail", () => ({
  fetchNewEnvelopes: (...args: unknown[]) => mockFetchEnvelopes(...args),
  fetchTextBodies: jest.fn(),
}));

import { syncAccount } from "../inbox-sync";
import { MailHostRefusedError } from "../mail-host-guard";
import { GMAIL_RECONNECT_MESSAGE, GmailTokenError } from "../gmail-oauth";
import { MAILBOX_SECRET_UNREADABLE, type EmailAccountRow } from "../inbox";

const account = { id: 1, userId: "user-1" } as unknown as EmailAccountRow;

describe("syncAccount lastError", () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
  const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
  afterAll(() => {
    warn.mockRestore();
    error.mockRestore();
  });
  beforeEach(() => {
    mockSet.mockReset();
    warn.mockClear();
    error.mockClear();
  });

  it("keeps the account connected after a driver error, with a generic text", async () => {
    mockFetchEnvelopes.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.5:993"));
    const r = await syncAccount("user-1", account);
    expect(r.fetched).toBe(0);
    // The first write is the touch every run starts with.
    expect(mockSet.mock.calls.map((c) => Object.keys(c[0] as object).sort())).toEqual([["updatedAt"], ["lastError", "updatedAt"]]);
    const written = mockSet.mock.calls[1]![0] as Record<string, unknown>;
    expect(written).not.toHaveProperty("status");
    expect(written.lastError).toBe("Assay could not reach your mail server. It will try again on the next sync.");
    const leaked = [r.error, written.lastError, ...warn.mock.calls.flat(), ...error.mock.calls.flat()].map(String);
    for (const text of leaked) expect(text).not.toMatch(/10\.0\.0\.5|ECONNREFUSED 10\.0\.0\.5:993/);
  });

  it("stores the refusal text for a refused host", async () => {
    mockFetchEnvelopes.mockRejectedValue(new MailHostRefusedError());
    await syncAccount("user-1", account);
    expect(mockSet.mock.calls.at(-1)?.[0]?.lastError).toBe(new MailHostRefusedError().message);
  });

  it("parks a Gmail account whose token Google refused, with the reconnect text", async () => {
    mockResolve.mockRejectedValueOnce(new GmailTokenError(GMAIL_RECONNECT_MESSAGE, false));
    const r = await syncAccount("user-1", account);
    expect(r.error).toBe(GMAIL_RECONNECT_MESSAGE);
    expect(r.refusal).toEqual({ message: GMAIL_RECONNECT_MESSAGE, transient: false });
    expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({ status: "error", lastError: GMAIL_RECONNECT_MESSAGE }));
  });

  it("returns an error code, touching only updatedAt, when the config fails for another reason", async () => {
    mockResolve.mockRejectedValueOnce(new Error("x"));
    const r = await syncAccount("user-1", account);
    expect(r).toEqual({ fetched: 0, stored: 0, error: "Error" });
    expect(mockSet.mock.calls.map((c) => Object.keys(c[0] as object))).toEqual([["updatedAt"]]);
    expect(warn.mock.calls).toEqual([["[inbox-sync] account 1: config Error"]]);
  });

  it("leaves a Gmail account alone when Google is only unreachable, touching only updatedAt", async () => {
    mockResolve.mockRejectedValueOnce(new GmailTokenError("Couldn't reach Google", true));
    const r = await syncAccount("user-1", account);
    expect(r.refusal).toEqual({ message: "Couldn't reach Google", transient: true });
    expect(mockSet.mock.calls.map((c) => Object.keys(c[0] as object))).toEqual([["updatedAt"]]);
  });

  describe("a stored secret that does not decrypt", () => {
    const env = process.env as Record<string, string | undefined>;
    const savedKey = env.BYOK_ENCRYPTION_KEY;
    afterEach(() => {
      if (savedKey === undefined) delete env.BYOK_ENCRYPTION_KEY;
      else env.BYOK_ENCRYPTION_KEY = savedKey;
    });

    it("parks the account with a clear message when the key is set", async () => {
      env.BYOK_ENCRYPTION_KEY = "some-key";
      mockResolve.mockResolvedValueOnce(null);
      const r = await syncAccount("user-1", account);
      expect(r.error).toBe(MAILBOX_SECRET_UNREADABLE);
      expect(r.refusal).toEqual({ message: MAILBOX_SECRET_UNREADABLE, transient: false });
      expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({ status: "error", lastError: MAILBOX_SECRET_UNREADABLE }));
    });

    it("touches only updatedAt when the key is unset", async () => {
      delete env.BYOK_ENCRYPTION_KEY;
      mockResolve.mockResolvedValueOnce(null);
      const r = await syncAccount("user-1", account);
      expect(r).toEqual({ fetched: 0, stored: 0, error: "encryption not configured" });
      expect(mockSet.mock.calls.map((c) => Object.keys(c[0] as object))).toEqual([["updatedAt"]]);
    });
  });
});
