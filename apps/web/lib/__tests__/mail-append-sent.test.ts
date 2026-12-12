/**
 * appendToSent saves the sent bytes in the mailbox the server marks \Sent, and skips the
 * providers that file SMTP mail in Sent themselves (a copy there would be a duplicate).
 */
jest.mock("../mail-host-guard", () => ({
  ...jest.requireActual("../mail-host-guard"),
  resolvePublicMailHost: jest.fn(async (host: string) => ({ address: "93.184.216.34", servername: host })),
}));

const mockList = jest.fn();
const mockAppend = jest.fn();
const mockLogout = jest.fn();
jest.mock("imapflow", () => ({
  ImapFlow: jest.fn().mockImplementation(() => ({
    connect: jest.fn(async () => undefined),
    getMailboxLock: jest.fn(async () => ({ release: jest.fn() })),
    list: mockList,
    append: mockAppend,
    logout: mockLogout,
    close: jest.fn(),
  })),
}));
jest.mock("mailparser", () => ({ simpleParser: jest.fn() }));

import { ImapFlow } from "imapflow";
import { appendToSent, type MailConfig } from "../mail";

const cfg: MailConfig = {
  email: "me@icloud.com",
  username: "me@icloud.com",
  password: "app-password",
  imapHost: "imap.mail.me.com",
  imapPort: 993,
  imapSecure: true,
  smtpHost: "smtp.mail.me.com",
  smtpPort: 587,
  smtpSecure: false,
};
const raw = Buffer.from("Message-ID: <a@b>\r\n\r\nhi\r\n");

beforeEach(() => {
  jest.mocked(ImapFlow).mockClear();
  mockList.mockReset().mockResolvedValue([{ path: "INBOX" }, { path: "Sent Messages", specialUse: "\\Sent" }]);
  mockAppend.mockReset().mockResolvedValue({ destination: "Sent Messages" });
  mockLogout.mockReset().mockResolvedValue(undefined);
});

describe("appendToSent", () => {
  it("appends the raw message, marked seen, to the \\Sent mailbox", async () => {
    await expect(appendToSent(cfg, raw)).resolves.toBe(true);
    expect(mockAppend).toHaveBeenCalledWith("Sent Messages", raw, ["\\Seen"]);
    expect(mockLogout).toHaveBeenCalled();
  });

  it("returns false and appends nothing when no mailbox is marked \\Sent", async () => {
    mockList.mockResolvedValue([{ path: "INBOX" }, { path: "Sent" }]);
    await expect(appendToSent(cfg, raw)).resolves.toBe(false);
    expect(mockAppend).not.toHaveBeenCalled();
  });

  it.each(["smtp.gmail.com", "SMTP.Gmail.com", "smtp.office365.com"])(
    "skips %s, which files SMTP mail in Sent itself, without connecting",
    async (smtpHost) => {
      await expect(appendToSent({ ...cfg, smtpHost }, raw)).resolves.toBe(false);
      expect(ImapFlow).not.toHaveBeenCalled();
    },
  );

  it("logs out when the append throws", async () => {
    mockAppend.mockRejectedValue(Object.assign(new Error("NO [OVERQUOTA]"), { code: "OVERQUOTA" }));
    await expect(appendToSent(cfg, raw)).rejects.toThrow("NO [OVERQUOTA]");
    expect(mockLogout).toHaveBeenCalled();
  });
});
