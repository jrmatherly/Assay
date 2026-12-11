/**
 * GET /api/user/export must include the connected mailbox (without secrets) and
 * every stored email of the user.
 */
const mockSelect = jest.fn();

jest.mock("../get-session-user", () => ({
  requireSessionUser: async () => ({ id: "u1" }),
}));
jest.mock("../rate-limit", () => ({ applyRateLimit: () => null }));
jest.mock("@ever-hust/db", () => {
  const actual = jest.requireActual("@ever-hust/db");
  return { ...actual, db: { select: (...a: unknown[]) => mockSelect(...a) } };
});

import { emailAccounts, emailMessages } from "@ever-hust/db";
import { getTableColumns } from "drizzle-orm";
import { GET } from "../../app/api/user/export/route";

const account = {
  email: "me@example.com",
  username: "me",
  authType: "password",
  imapHost: "imap.example.com",
  imapPort: 993,
  imapSecure: true,
  smtpHost: "smtp.example.com",
  smtpPort: 465,
  smtpSecure: true,
  status: "connected",
  lastSyncedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};
const message = { id: 1, direction: "inbound", receivedAt: "2026-01-02T00:00:00.000Z", category: "interview" };

/** A drizzle-like chain: awaiting it, or `.limit()`, yields the rows set for the table. */
function chain(rows: unknown[]) {
  const c: Record<string, unknown> = {
    from: () => c,
    where: () => c,
    limit: () => Promise.resolve(rows),
    then: (res: (v: unknown[]) => unknown) => Promise.resolve(rows).then(res),
  };
  return c;
}

let accountFields: Record<string, unknown> | undefined;

beforeEach(() => {
  accountFields = undefined;
  mockSelect.mockReset();
  mockSelect.mockImplementation((fields?: Record<string, unknown>) => {
    // Pick rows by the column set: only the account query names email_accounts columns.
    if (fields && "imapHost" in fields) {
      accountFields = fields;
      return chain([account]);
    }
    if (fields === undefined) return chain([]);
    return chain([]);
  });
});

describe("GET /api/user/export mailbox data", () => {
  it("includes the mailbox without secrets, and keeps the existing keys", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.mailbox).toEqual(account);
    for (const secret of ["passwordEnc", "oauthRefreshTokenEnc", "lastError", "uidValidity", "lastUid", "labelFailures"]) {
      expect(accountFields).not.toHaveProperty(secret);
      expect(body.mailbox).not.toHaveProperty(secret);
    }
    for (const key of ["profile", "favorites", "applications", "chatSessions", "chatMessages", "alerts", "apiKeys", "referralCredits"]) {
      expect(body).toHaveProperty(key);
    }
    // Every selected field is a real email_accounts column
    expect(Object.keys(accountFields ?? {}).every((k) => k in getTableColumns(emailAccounts))).toBe(true);
  });

  it("has mailbox null when none is connected, and exports every message column", async () => {
    mockSelect.mockImplementation((fields?: Record<string, unknown>) => {
      if (fields && "imapHost" in fields) return chain([]);
      return chain(fields === undefined ? [message] : []);
    });
    const body = await (await GET()).json();

    expect(body.mailbox).toBeNull();
    // select() with no fields = all columns of email_messages (incl. received_at, reply_to, ...)
    expect(body.mailboxMessages).toEqual([message]);
    expect(Object.keys(getTableColumns(emailMessages))).toEqual(
      expect.arrayContaining(["receivedAt", "replyTo", "inReplyTo", "referencesHeader", "categoryConfidence"]),
    );
  });
});
