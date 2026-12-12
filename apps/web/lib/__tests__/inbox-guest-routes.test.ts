/**
 * The inbox routes refuse a guest (anonymous) session with 403 before touching the database, so a
 * throwaway account can't connect a mailbox to blast mail or test passwords. DELETE stays open: a
 * guest who connected before this release must still be able to remove the stored password and mail.
 */
const mockGetSession = jest.fn();
jest.mock("@ever-hust/auth", () => ({ auth: { api: { getSession: (...a: unknown[]) => mockGetSession(...a) } } }));
jest.mock("next/headers", () => ({ headers: async () => new Headers() }));

const mockWhere = jest.fn().mockResolvedValue(undefined);
const mockDb = {
  select: jest.fn(),
  insert: jest.fn(),
  delete: jest.fn(() => ({ where: mockWhere })),
  update: jest.fn(() => ({ set: () => ({ where: mockWhere }) })),
};
jest.mock("@ever-hust/db", () => ({ db: mockDb, applications: {}, emailAccounts: {}, emailMessages: {}, jobs: {} }));
jest.mock("@ever-hust/ai/crypto", () => ({ encryptApiKey: (s: string) => `enc:${s}` }));
jest.mock("../inbox", () => ({
  loadAccount: async () => null,
  publicAccount: () => ({ connected: true }),
  resolveMailConfig: jest.fn(),
}));
jest.mock("../mail", () => ({
  detectMailPreset: jest.fn(),
  knownPort: jest.fn(),
  verifyConnection: jest.fn(),
  sendMail: jest.fn(),
  threadKeyFor: jest.fn(),
}));
jest.mock("../inbox-sync", () => ({ syncAccount: jest.fn() }));
jest.mock("../gmail-oauth", () => ({
  GmailTokenError: class extends Error {},
  gmailOauthConfigured: () => true,
  buildAuthUrl: () => "https://accounts.example.test/consent",
  signState: () => "state",
}));

import * as account from "../../app/api/inbox/account/route";
import { POST as send } from "../../app/api/inbox/send/route";
import { POST as sync } from "../../app/api/inbox/sync/route";
import { GET as messages } from "../../app/api/inbox/messages/route";
import { GET as oauthStart } from "../../app/api/inbox/oauth/google/start/route";

const jsonPost = (body: unknown) =>
  new Request("http://localhost/api/inbox", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const asGuest = (isAnonymous: boolean | null) =>
  mockGetSession.mockResolvedValue({ user: { id: "g1", isAnonymous } });

beforeEach(() => {
  jest.clearAllMocks();
  mockWhere.mockResolvedValue(undefined);
});

describe("inbox routes refuse a guest", () => {
  const cases: [string, () => Promise<Response>][] = [
    ["GET /api/inbox/account", () => account.GET()],
    ["POST /api/inbox/account", () => account.POST(jsonPost({ email: "a@example.com", password: "p" }))],
    ["POST /api/inbox/send", () => send(jsonPost({ to: "a@example.com", subject: "s", body: "b" }))],
    ["POST /api/inbox/sync", () => sync()],
    ["GET /api/inbox/messages", () => messages()],
    ["GET /api/inbox/oauth/google/start", () => oauthStart()],
  ];

  it.each(cases)("%s answers 403 and never reads the database", async (_name, call) => {
    asGuest(true);
    const res = await call();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Create an account to use the Inbox" });
    for (const fn of Object.values(mockDb)) expect(fn).not.toHaveBeenCalled();
  });

  it("lets a signed-up user read the account", async () => {
    asGuest(false);
    const res = await account.GET();
    expect(res.status).toBe(200);
  });

  it("reads a missing isAnonymous as not a guest", async () => {
    asGuest(null);
    const res = await account.GET();
    expect(res.status).toBe(200);
  });

  it("still lets a guest disconnect, deleting the stored account", async () => {
    asGuest(true);
    const res = await account.DELETE();
    expect(res.status).toBe(200);
    expect(mockDb.delete).toHaveBeenCalled();
  });
});
