/**
 * GET /api/user/export must include the connected mailbox (without secrets) and
 * every stored email of the user.
 */
const mockSelect = jest.fn();

jest.mock("../get-session-user", () => ({
  requireSessionUser: async () => ({ id: "u1" }),
}));
jest.mock("../rate-limit", () => ({ applyRateLimit: () => null }));
jest.mock("drizzle-orm", () => ({
  ...jest.requireActual("drizzle-orm"),
  eq: (col: unknown, val: unknown) => ({ col, val }),
}));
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

/** Every from()/where() pair the route issued, with rows keyed by the table queried. */
let calls: { table: unknown; where: unknown }[];

function chain(rowsByTable: Map<unknown, unknown[]>) {
  const call: { table: unknown; where: unknown } = { table: undefined, where: undefined };
  calls.push(call);
  let rows: unknown[] = [];
  const c: Record<string, unknown> = {
    from: (table: unknown) => {
      call.table = table;
      rows = rowsByTable.get(table) ?? [];
      return c;
    },
    where: (w: unknown) => {
      call.where = w;
      return c;
    },
    limit: () => Promise.resolve(rows),
    then: (res: (v: unknown[]) => unknown) => Promise.resolve(rows).then(res),
  };
  return c;
}

function setRows(rowsByTable: Map<unknown, unknown[]>) {
  mockSelect.mockImplementation(() => chain(rowsByTable));
}

let accountFields: Record<string, unknown> | undefined;

beforeEach(() => {
  accountFields = undefined;
  calls = [];
  mockSelect.mockReset();
  mockSelect.mockImplementation((fields?: Record<string, unknown>) => {
    if (fields && "imapHost" in fields) accountFields = fields;
    return chain(new Map<unknown, unknown[]>([[emailAccounts, [account]], [emailMessages, [message]]]));
  });
});

const whereOf = (table: unknown) => calls.find((c) => c.table === table)?.where;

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

  it("returns the messages of email_messages only, each query filtered by the session user", async () => {
    const body = await (await GET()).json();

    // Rows come back only for the right table: any other table yields [].
    expect(body.mailboxMessages).toEqual([message]);
    expect(body.favorites).toEqual([]);
    expect(whereOf(emailMessages)).toEqual({ col: emailMessages.userId, val: "u1" });
    expect(whereOf(emailAccounts)).toEqual({ col: emailAccounts.userId, val: "u1" });
    // select() with no fields = all columns of email_messages (incl. received_at, reply_to, ...)
    expect(Object.keys(getTableColumns(emailMessages))).toEqual(
      expect.arrayContaining(["receivedAt", "replyTo", "inReplyTo", "referencesHeader", "categoryConfidence"]),
    );
  });

  it("has mailbox null when none is connected", async () => {
    setRows(new Map());
    const body = await (await GET()).json();
    expect(body.mailbox).toBeNull();
    expect(body.mailboxMessages).toEqual([]);
  });
});
