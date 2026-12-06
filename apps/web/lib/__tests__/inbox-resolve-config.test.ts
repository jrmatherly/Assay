/**
 * resolveMailConfig only checks the server the caller will contact, so a bad
 * endpoint on the unused protocol doesn't block sync (IMAP) or sending (SMTP).
 */
const mockLookup = jest.fn();
jest.mock("node:dns", () => ({ promises: { lookup: (...args: unknown[]) => mockLookup(...args) } }));
jest.mock("@ever-hust/db", () => ({ db: {}, emailAccounts: {} }));
jest.mock("@ever-hust/ai/crypto", () => ({ decryptApiKey: (s: string) => s.replace(/^enc:/, "") }));

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveMailConfig, type EmailAccountRow } from "../inbox";
import { MailHostRefusedError } from "../mail-host-guard";
import { GMAIL_RECONNECT_MESSAGE, GmailTokenError } from "../gmail-oauth";

function account(over: Partial<EmailAccountRow>): EmailAccountRow {
  return {
    email: "me@example.com",
    username: "me@example.com",
    authType: "password",
    passwordEnc: "enc:secret",
    oauthRefreshTokenEnc: null,
    imapHost: "imap.example.com",
    imapPort: 993,
    imapSecure: true,
    smtpHost: "smtp.example.com",
    smtpPort: 465,
    smtpSecure: true,
    ...over,
  } as EmailAccountRow;
}

describe("resolveMailConfig host guard", () => {
  beforeEach(() => {
    mockLookup.mockReset();
    mockLookup.mockImplementation(async (host: string) => [
      { address: /^\d+\.\d+\.\d+\.\d+$/.test(host) ? host : "93.184.216.34", family: 4 },
    ]);
  });

  it("refuses an internal IMAP host for sync and for both", async () => {
    const a = account({ imapHost: "10.0.0.5" });
    await expect(resolveMailConfig(a, "imap")).rejects.toBeInstanceOf(MailHostRefusedError);
    await expect(resolveMailConfig(a)).rejects.toBeInstanceOf(MailHostRefusedError);
  });

  it("does not let a bad SMTP host block IMAP sync", async () => {
    const cfg = await resolveMailConfig(account({ smtpHost: "127.0.0.1" }), "imap");
    expect(cfg?.password).toBe("secret");
  });

  it("does not let a bad IMAP host block SMTP sending", async () => {
    const cfg = await resolveMailConfig(account({ imapHost: "127.0.0.1" }), "smtp");
    expect(cfg?.password).toBe("secret");
  });

  it("refuses an internal SMTP host for sending", async () => {
    await expect(resolveMailConfig(account({ smtpHost: "169.254.169.254" }), "smtp")).rejects.toBeInstanceOf(
      MailHostRefusedError,
    );
  });

  it("refuses a non-mail stored port", async () => {
    await expect(resolveMailConfig(account({ imapPort: 6379 }), "imap")).rejects.toBeInstanceOf(
      MailHostRefusedError,
    );
  });
});

describe("resolveMailConfig for a Gmail (OAuth) account", () => {
  const oauth = () => account({ authType: "oauth", passwordEnc: null, oauthRefreshTokenEnc: "enc:refresh" });
  const fetchMock = jest.fn();
  const realFetch = global.fetch;
  beforeEach(() => {
    mockLookup.mockReset();
    mockLookup.mockImplementation(async () => [{ address: "93.184.216.34", family: 4 }]);
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    process.env.GMAIL_INBOX_CLIENT_ID = "id";
    process.env.GMAIL_INBOX_CLIENT_SECRET = "secret";
  });
  afterAll(() => {
    global.fetch = realFetch;
    delete process.env.GMAIL_INBOX_CLIENT_ID;
    delete process.env.GMAIL_INBOX_CLIENT_SECRET;
  });

  const reply = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });

  it("uses a fresh access token", async () => {
    fetchMock.mockResolvedValue(reply(200, { access_token: "tok" }));
    await expect(resolveMailConfig(oauth(), "smtp")).resolves.toMatchObject({ accessToken: "tok" });
  });

  it("asks the user to reconnect when Google refuses the refresh token", async () => {
    fetchMock.mockResolvedValue(reply(400, { error: "invalid_grant" }));
    const err = await resolveMailConfig(oauth(), "smtp").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GmailTokenError);
    expect(err).toMatchObject({ transient: false, message: GMAIL_RECONNECT_MESSAGE });
  });

  it("treats a refusal of the server's own setup as transient, and logs it", async () => {
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValue(reply(401, { error: "invalid_client" }));
    await expect(resolveMailConfig(oauth(), "smtp")).rejects.toMatchObject({ transient: true });
    expect(err).toHaveBeenCalledWith(expect.stringContaining("invalid_client"));
    err.mockRestore();
  });

  it("reads the app URL at run time, so Next does not inline the build's", () => {
    const src = readFileSync(join(__dirname, "../gmail-oauth.ts"), "utf8");
    expect(src).not.toMatch(/process\.env\.NEXT_PUBLIC_/);
  });

  it("treats Google failing or unreachable as transient", async () => {
    fetchMock.mockResolvedValue(reply(503, {}));
    await expect(resolveMailConfig(oauth(), "smtp")).rejects.toMatchObject({ transient: true });
    fetchMock.mockRejectedValue(new Error("ECONNRESET"));
    await expect(resolveMailConfig(oauth(), "smtp")).rejects.toMatchObject({ transient: true });
  });

  it("asks for an app password when the server no longer has Gmail OAuth set up", async () => {
    delete process.env.GMAIL_INBOX_CLIENT_SECRET;
    await expect(resolveMailConfig(oauth(), "smtp")).rejects.toMatchObject({ transient: false, message: expect.stringMatching(/app password/) });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
