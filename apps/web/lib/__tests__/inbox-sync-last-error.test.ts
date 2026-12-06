/**
 * syncAccount stores lastError, which GET /api/inbox/account returns to the client:
 * it must never carry the driver's text (addresses, ports, server banners).
 */
const mockSet = jest.fn();
jest.mock("@ever-hust/db", () => ({
  db: {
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
}));
jest.mock("drizzle-orm", () => ({ and: jest.fn(), eq: jest.fn(), inArray: jest.fn() }));
jest.mock("../application-pipeline", () => ({ advanceApplicationStage: jest.fn() }));
const mockResolve = jest.fn(async () => ({ imapHost: "imap.example.com" }) as unknown);
jest.mock("../inbox", () => ({ resolveMailConfig: () => mockResolve() }));
const mockFetchRecent = jest.fn();
jest.mock("../mail", () => ({ fetchRecent: (...args: unknown[]) => mockFetchRecent(...args) }));

import { syncAccount } from "../inbox-sync";
import { MailHostRefusedError } from "../mail-host-guard";
import { GMAIL_RECONNECT_MESSAGE, GmailTokenError } from "../gmail-oauth";
import type { EmailAccountRow } from "../inbox";

const account = { id: 1, userId: "user-1" } as unknown as EmailAccountRow;

describe("syncAccount lastError", () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
  afterAll(() => warn.mockRestore());
  beforeEach(() => mockSet.mockReset());

  it("stores a generic text for a driver error", async () => {
    mockFetchRecent.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.5:993"));
    const r = await syncAccount("user-1", account);
    expect(r.fetched).toBe(0);
    expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({ status: "error" }));
    const stored = String(mockSet.mock.calls[0]?.[0]?.lastError);
    expect(stored).not.toMatch(/ECONNREFUSED|10\.0\.0\.5|993/);
  });

  it("stores the refusal text for a refused host", async () => {
    mockFetchRecent.mockRejectedValue(new MailHostRefusedError());
    await syncAccount("user-1", account);
    expect(mockSet.mock.calls[0]?.[0]?.lastError).toBe(new MailHostRefusedError().message);
  });

  it("parks a Gmail account whose token Google refused, with the reconnect text", async () => {
    mockResolve.mockRejectedValueOnce(new GmailTokenError(GMAIL_RECONNECT_MESSAGE, false));
    const r = await syncAccount("user-1", account);
    expect(r.error).toBe(GMAIL_RECONNECT_MESSAGE);
    expect(r.refusal).toEqual({ message: GMAIL_RECONNECT_MESSAGE, transient: false });
    expect(mockSet).toHaveBeenCalledWith(expect.objectContaining({ status: "error", lastError: GMAIL_RECONNECT_MESSAGE }));
  });

  it("leaves a Gmail account alone when Google is only unreachable", async () => {
    mockResolve.mockRejectedValueOnce(new GmailTokenError("Couldn't reach Google", true));
    const r = await syncAccount("user-1", account);
    expect(r.refusal).toEqual({ message: "Couldn't reach Google", transient: true });
    expect(mockSet).not.toHaveBeenCalled();
  });
});
