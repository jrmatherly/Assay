/**
 * POST /api/inbox/account: a user-supplied IMAP/SMTP host must be refused before
 * any connection is attempted, so the server can't probe its internal network.
 */
const mockLookup = jest.fn();
jest.mock("node:dns", () => ({ promises: { lookup: (...args: unknown[]) => mockLookup(...args) } }));

const mockVerify = jest.fn();
const mockDetect = jest.fn();
jest.mock("../mail", () => ({
  detectMailPreset: (...args: unknown[]) => mockDetect(...args),
  knownPort: jest.requireActual("../mail").knownPort,
  verifyConnection: (...args: unknown[]) => mockVerify(...args),
}));

const mockInsert = jest.fn();
const mockDelete = jest.fn();
const mockUpdate = jest.fn();
jest.mock("@ever-hust/db", () => ({
  db: {
    insert: (...args: unknown[]) => mockInsert(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
    update: (...args: unknown[]) => mockUpdate(...args),
  },
  emailAccounts: {},
  applications: {},
}));
jest.mock("@ever-hust/ai/crypto", () => ({
  encryptApiKey: (s: string) => `enc:${s}`,
  decryptApiKey: (s: string) => s.replace(/^enc:/, ""),
}));
jest.mock("../get-session-user", () => ({
  requireNonGuestUser: async () => ({ id: "user-1" }),
  requireSessionUser: async () => ({ id: "user-1" }),
}));
const mockRateLimit = jest.fn();
jest.mock("../rate-limit", () => ({ applyRateLimit: (...a: unknown[]) => mockRateLimit(...a) }));
const mockLoadAccount = jest.fn(async (): Promise<unknown> => null);
jest.mock("../inbox", () => ({
  loadAccount: () => mockLoadAccount(),
  publicAccount: () => ({ connected: true }),
  revokeStoredGoogleToken: jest.requireActual("../inbox").revokeStoredGoogleToken,
}));
const mockRevoke = jest.fn();
jest.mock("../gmail-oauth", () => ({
  ...jest.requireActual("../gmail-oauth"),
  revokeGoogleToken: (...a: unknown[]) => mockRevoke(...a),
}));

import { DELETE, POST } from "../../app/api/inbox/account/route";

function post(body: Record<string, unknown>) {
  return POST(
    new Request("http://localhost/api/inbox/account", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "me@example.com", password: "app-password", ...body }),
    }),
  );
}

describe("POST /api/inbox/account host guard", () => {
  beforeEach(() => {
    mockLookup.mockReset();
    mockVerify.mockReset();
    mockInsert.mockReset();
    mockDetect.mockReset().mockResolvedValue(null);
    mockLookup.mockImplementation(async (host: string) => [
      { address: /^\d+\.\d+\.\d+\.\d+$/.test(host) ? host : "93.184.216.34", family: 4 },
    ]);
  });

  it("returns 400 for a loopback IMAP host and never connects", async () => {
    const res = await post({ imapHost: "127.0.0.1", smtpHost: "smtp.example.com" });
    expect(res.status).toBe(400);
    expect(mockVerify).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("returns 400 for an internal SMTP host and never connects", async () => {
    const res = await post({ imapHost: "imap.example.com", smtpHost: "169.254.169.254" });
    expect(res.status).toBe(400);
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("returns 400 for a non-mail port and never connects", async () => {
    const res = await post({ imapHost: "imap.example.com", imapPort: 6379, smtpHost: "smtp.example.com" });
    expect(res.status).toBe(400);
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("does not leak driver details for refused hosts", async () => {
    const res = await post({ imapHost: "10.0.0.5", smtpHost: "smtp.example.com" });
    const text = await res.text();
    expect(text).not.toMatch(/ECONNREFUSED|ETIMEDOUT|10\.0\.0\.5/);
  });

  it("still verifies and proceeds for public hosts on mail ports", async () => {
    mockVerify.mockResolvedValue(undefined);
    mockInsert.mockReturnValue({ values: () => ({ onConflictDoUpdate: async () => undefined }) });
    const res = await post({ imapHost: "imap.example.com", smtpHost: "smtp.example.com" });
    expect(res.status).toBe(200);
    expect(mockVerify).toHaveBeenCalledTimes(1);
  });

  it("resets the sync watermark, so a different mailbox starts with a first sync", async () => {
    mockVerify.mockResolvedValue(undefined);
    const onConflictDoUpdate = jest.fn(async () => undefined);
    const values = jest.fn(() => ({ onConflictDoUpdate }));
    mockInsert.mockReturnValue({ values });
    await post({ imapHost: "imap.example.com", smtpHost: "smtp.example.com" });
    const reset = { uidValidity: null, lastUid: null, labelFailures: null };
    expect(values).toHaveBeenCalledWith(expect.objectContaining(reset));
    expect(onConflictDoUpdate).toHaveBeenCalledWith(expect.objectContaining({ set: expect.objectContaining(reset) }));
  });
});

describe("POST /api/inbox/account server settings", () => {
  const verifiedConfig = () => mockVerify.mock.calls[0]![0] as Record<string, unknown>;

  beforeEach(() => {
    mockVerify.mockReset().mockResolvedValue(undefined);
    mockDetect.mockReset().mockResolvedValue(null);
    mockInsert.mockReset().mockReturnValue({ values: () => ({ onConflictDoUpdate: async () => undefined }) });
    mockLookup.mockImplementation(async () => [{ address: "93.184.216.34", family: 4 }]);
  });

  it("uses the detected servers for a custom domain, with STARTTLS on 587", async () => {
    mockDetect.mockResolvedValue({ imapHost: "imap.mail.me.com", imapPort: 993, smtpHost: "smtp.mail.me.com", smtpPort: 587 });
    const res = await post({ email: "me@example.net" });
    expect(res.status).toBe(200);
    expect(mockDetect).toHaveBeenCalledWith("me@example.net");
    expect(verifiedConfig()).toMatchObject({
      imapHost: "imap.mail.me.com", imapPort: 993, imapSecure: true,
      smtpHost: "smtp.mail.me.com", smtpPort: 587, smtpSecure: false,
    });
  });

  it("derives TLS from the ports the user enters", async () => {
    await post({ imapHost: "imap.example.com", imapPort: 143, smtpHost: "smtp.example.com", smtpPort: 587 });
    expect(verifiedConfig()).toMatchObject({ imapSecure: false, smtpSecure: false });
    mockVerify.mockClear();
    await post({ imapHost: "imap.example.com", smtpHost: "smtp.example.com" });
    expect(verifiedConfig()).toMatchObject({ imapPort: 993, imapSecure: true, smtpPort: 465, smtpSecure: true });
  });

  it("logs in with the username when one is given, else the address", async () => {
    await post({ email: "me@example.net", username: "me@icloud.com", imapHost: "imap.example.com", smtpHost: "smtp.example.com" });
    expect(verifiedConfig()).toMatchObject({ email: "me@example.net", username: "me@icloud.com" });
    mockVerify.mockClear();
    await post({ email: "me@example.net", imapHost: "imap.example.com", smtpHost: "smtp.example.com" });
    expect(verifiedConfig()).toMatchObject({ username: "me@example.net" });
  });

  it("gives a typed host the default port, not the detected one, and skips detection when both are typed", async () => {
    mockDetect.mockResolvedValue({ imapHost: "imap.mail.me.com", imapPort: 993, smtpHost: "smtp.mail.me.com", smtpPort: 587 });
    await post({ email: "me@example.net", smtpHost: "smtp.custom.example" });
    expect(verifiedConfig()).toMatchObject({
      imapHost: "imap.mail.me.com", imapPort: 993,
      smtpHost: "smtp.custom.example", smtpPort: 465, smtpSecure: true,
    });
    mockVerify.mockClear();
    mockDetect.mockClear();
    await post({ email: "me@example.net", imapHost: "imap.example.com", smtpHost: "smtp.example.com" });
    expect(mockDetect).not.toHaveBeenCalled();
  });

  it("gives a typed known host its provider's port when detection found nothing", async () => {
    await post({ email: "me@example.net", imapHost: "imap.mail.me.com", smtpHost: "SMTP.mail.me.com" });
    expect(verifiedConfig()).toMatchObject({ imapPort: 993, imapSecure: true, smtpPort: 587, smtpSecure: false });
  });

  it("names a refused port in the error", async () => {
    const res = await post({ imapHost: "imap.example.com", smtpHost: "smtp.example.com", smtpPort: 2526 });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("Port 2526 isn't a mail port");
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("refuses SMTP port 25", async () => {
    const res = await post({ imapHost: "imap.example.com", smtpHost: "smtp.example.com", smtpPort: 25 });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("Port 25 isn't a mail port");
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("uses STARTTLS on SMTP 2525, and an explicit TLS flag wins over the port", async () => {
    for (const smtpPort of [2525]) {
      mockVerify.mockClear();
      await post({ imapHost: "imap.example.com", smtpHost: "smtp.example.com", smtpPort });
      expect(verifiedConfig()).toMatchObject({ smtpPort, smtpSecure: false });
    }
    mockVerify.mockClear();
    await post({ imapHost: "imap.example.com", smtpHost: "smtp.example.com", smtpPort: 587, smtpSecure: true, imapSecure: false });
    expect(verifiedConfig()).toMatchObject({ smtpSecure: true, imapSecure: false });
  });

  it("asks for the servers when none are detected or entered", async () => {
    const res = await post({ email: "me@example.net" });
    expect(res.status).toBe(400);
    expect(mockVerify).not.toHaveBeenCalled();
  });
});

describe("POST /api/inbox/account email and limit", () => {
  beforeEach(() => {
    mockVerify.mockReset();
    mockRateLimit.mockClear();
    mockDetect.mockReset().mockResolvedValue(null);
  });

  it.each(["a@example.com\r\nBcc: b@example.net", "a@example.com, b@example.net"])(
    "answers 400 for %j before connecting",
    async (email) => {
      const res = await post({ email, imapHost: "imap.example.com", smtpHost: "smtp.example.com" });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Enter one valid email address");
      expect(mockVerify).not.toHaveBeenCalled();
    },
  );

  it("asks for both fields when the password is missing", async () => {
    const res = await post({ password: "", imapHost: "imap.example.com", smtpHost: "smtp.example.com" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Email and password (app password) are required");
  });

  it("counts a connect on the inboxConnect tier", async () => {
    await post({ imapHost: "imap.example.com", smtpHost: "smtp.example.com" });
    expect(mockRateLimit).toHaveBeenCalledWith("user-1", "inboxConnect");
  });
});

describe("revoking the Google token", () => {
  const oauthAccount = { authType: "oauth", oauthRefreshTokenEnc: "enc:old-refresh", passwordEnc: null };
  const passwordAccount = { authType: "password", oauthRefreshTokenEnc: null, passwordEnc: "enc:pw" };
  let order: string[];

  beforeEach(() => {
    order = [];
    mockRevoke.mockReset().mockImplementation(async () => {
      order.push("revoke");
      return true;
    });
    mockDelete.mockReset().mockImplementation(() => {
      order.push("delete");
      return { where: async () => undefined };
    });
    mockUpdate.mockReset().mockReturnValue({ set: () => ({ where: async () => undefined }) });
    mockLoadAccount.mockReset().mockResolvedValue(null);
  });

  it("DELETE revokes an OAuth account's decrypted token before deleting it", async () => {
    mockLoadAccount.mockResolvedValue(oauthAccount);
    const res = await DELETE();
    expect(res.status).toBe(200);
    expect(mockRevoke).toHaveBeenCalledWith("old-refresh");
    expect(order).toEqual(["revoke", "delete"]);
  });

  it("DELETE still deletes and answers 200 when Google refuses the revoke", async () => {
    mockLoadAccount.mockResolvedValue(oauthAccount);
    mockRevoke.mockResolvedValue(false);
    const res = await DELETE();
    expect(res.status).toBe(200);
    expect(mockDelete).toHaveBeenCalledTimes(1);
  });

  it("DELETE makes no revoke call for a password account", async () => {
    mockLoadAccount.mockResolvedValue(passwordAccount);
    const res = await DELETE();
    expect(res.status).toBe(200);
    expect(mockRevoke).not.toHaveBeenCalled();
  });

  it("a password POST over an OAuth account revokes the old token once the new mailbox verifies", async () => {
    mockLookup.mockImplementation(async () => [{ address: "93.184.216.34", family: 4 }]);
    mockDetect.mockReset().mockResolvedValue(null);
    mockVerify.mockReset().mockImplementation(async () => {
      order.push("verify");
    });
    mockInsert.mockReset().mockReturnValue({ values: () => ({ onConflictDoUpdate: async () => undefined }) });
    mockLoadAccount.mockResolvedValue(oauthAccount);
    const res = await post({ imapHost: "imap.example.com", smtpHost: "smtp.example.com" });
    expect(res.status).toBe(200);
    expect(mockRevoke).toHaveBeenCalledWith("old-refresh");
    expect(order).toEqual(["verify", "revoke"]);
  });

  it("a POST whose mailbox fails to verify keeps the old token", async () => {
    mockLookup.mockImplementation(async () => [{ address: "93.184.216.34", family: 4 }]);
    mockVerify.mockReset().mockRejectedValue(new Error("auth failed"));
    mockLoadAccount.mockResolvedValue(oauthAccount);
    const res = await post({ imapHost: "imap.example.com", smtpHost: "smtp.example.com" });
    expect(res.status).toBe(400);
    expect(mockRevoke).not.toHaveBeenCalled();
  });
});
