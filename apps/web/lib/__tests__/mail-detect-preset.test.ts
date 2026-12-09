/**
 * detectMailPreset: a custom domain hosted on iCloud or Google Workspace gets its provider's
 * servers from the domain's MX hosts. Before, only the address's own domain was looked up, so an
 * iCloud custom domain got no servers and SMTP fell back to port 465, which iCloud doesn't answer.
 */
jest.mock("imapflow", () => ({ ImapFlow: jest.fn() }));
jest.mock("mailparser", () => ({ simpleParser: jest.fn() }));
jest.mock("nodemailer", () => ({ __esModule: true, default: { createTransport: jest.fn() } }));

import { detectMailPreset } from "../mail";

const ICLOUD = { imapHost: "imap.mail.me.com", imapPort: 993, smtpHost: "smtp.mail.me.com", smtpPort: 587 };
const GMAIL = { imapHost: "imap.gmail.com", imapPort: 993, smtpHost: "smtp.gmail.com", smtpPort: 465 };

const mx = (...hosts: string[]) => jest.fn(async () => hosts);

describe("detectMailPreset", () => {
  it("uses a known mail domain without a DNS lookup", async () => {
    const resolve = mx();
    await expect(detectMailPreset("me@iCloud.com", resolve)).resolves.toEqual(ICLOUD);
    await expect(detectMailPreset("me@gmail.com", resolve)).resolves.toEqual(GMAIL);
    expect(resolve).not.toHaveBeenCalled();
  });

  it("gives a custom domain on iCloud the iCloud servers", async () => {
    const resolve = mx("mx01.mail.icloud.com.", "mx02.mail.icloud.com");
    await expect(detectMailPreset("me@example.net", resolve)).resolves.toEqual(ICLOUD);
    expect(resolve).toHaveBeenCalledWith("example.net");
  });

  it("gives a custom domain on Google Workspace the Gmail servers", async () => {
    await expect(detectMailPreset("me@example.org", mx("ASPMX.L.GOOGLE.COM"))).resolves.toEqual(GMAIL);
    await expect(detectMailPreset("me@example.org", mx("alt1.aspmx.l.google.com"))).resolves.toEqual(GMAIL);
    await expect(detectMailPreset("me@example.org", mx("smtp.google.com"))).resolves.toEqual(GMAIL);
  });

  it("returns null for other MX hosts, a failed lookup or no domain", async () => {
    await expect(detectMailPreset("me@example.com", mx("example-com.mail.protection.outlook.com"))).resolves.toBeNull();
    await expect(detectMailPreset("me@example.com", mx("mail.icloud.com.example.com"))).resolves.toBeNull();
    await expect(
      detectMailPreset("me@example.com", jest.fn(async () => Promise.reject(Object.assign(new Error("x"), { code: "ENOTFOUND" })))),
    ).resolves.toBeNull();
    await expect(detectMailPreset("not-an-address", mx("mx01.mail.icloud.com"))).resolves.toBeNull();
  });
});
