import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { simpleParser } from "mailparser";
import { promises as dnsPromises } from "node:dns";
import { MailHostRefusedError, resolvePublicMailHost } from "./mail-host-guard";

/**
 * Server-only email access for the Inbox: read an existing mailbox over IMAP and
 * send from it over SMTP. Works with any provider (Gmail, Outlook, iCloud, custom)
 * using an app-specific password — no OAuth-app verification required. Imported
 * ONLY by API route handlers (never client components).
 */

export interface MailConfig {
  email: string;
  username: string;
  /** Decrypted app password (password auth). Omit when using OAuth. */
  password?: string;
  /** Fresh OAuth access token (XOAUTH2). When set, used instead of password. */
  accessToken?: string;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
}

export interface ParsedMail {
  uid: number | null;
  messageId: string | null;
  threadKey: string | null;
  fromAddr: string | null;
  toAddrs: string | null;
  subject: string | null;
  snippet: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  sentAt: Date | null;
}

/** A provider's servers. TLS is not listed: the account route derives it from the port. */
export type MailPreset = Pick<MailConfig, "imapHost" | "imapPort" | "smtpHost" | "smtpPort">;

const GMAIL: MailPreset = { imapHost: "imap.gmail.com", imapPort: 993, smtpHost: "smtp.gmail.com", smtpPort: 465 };
const OUTLOOK: MailPreset = { imapHost: "outlook.office365.com", imapPort: 993, smtpHost: "smtp.office365.com", smtpPort: 587 };
const YAHOO: MailPreset = { imapHost: "imap.mail.yahoo.com", imapPort: 993, smtpHost: "smtp.mail.yahoo.com", smtpPort: 465 };
// Apple's published settings; smtp.mail.me.com does not answer on 465.
const ICLOUD: MailPreset = { imapHost: "imap.mail.me.com", imapPort: 993, smtpHost: "smtp.mail.me.com", smtpPort: 587 };
const AOL: MailPreset = { imapHost: "imap.aol.com", imapPort: 993, smtpHost: "smtp.aol.com", smtpPort: 465 };
const FASTMAIL: MailPreset = { imapHost: "imap.fastmail.com", imapPort: 993, smtpHost: "smtp.fastmail.com", smtpPort: 465 };

const DOMAIN_PRESETS: Record<string, MailPreset> = {
  "gmail.com": GMAIL,
  "googlemail.com": GMAIL,
  "outlook.com": OUTLOOK,
  "hotmail.com": OUTLOOK,
  "live.com": OUTLOOK,
  "office365.com": OUTLOOK,
  "yahoo.com": YAHOO,
  "icloud.com": ICLOUD,
  "me.com": ICLOUD,
  "aol.com": AOL,
  "fastmail.com": FASTMAIL,
  "fastmail.fm": FASTMAIL,
};

// Regional Yahoo Mail domains (yahoo.co.uk, yahoo.fr, yahoo.com.br); Yahoo Japan runs its own servers.
const REGIONAL_YAHOO = /^yahoo\.(?:com?\.)?[a-z]{2}$/;

/**
 * Providers that host custom domains, recognised by the domain's MX hosts. Microsoft 365 is
 * left out: Exchange Online refuses password logins over IMAP and SMTP.
 */
function presetForMx(mxHost: string): MailPreset | null {
  const host = mxHost.toLowerCase().replace(/\.$/, "");
  if (host.endsWith(".mail.icloud.com")) return ICLOUD;
  if (host === "smtp.google.com" || host.endsWith("aspmx.l.google.com")) return GMAIL;
  return null;
}

/** The port a known provider serves `host` on (`imap.mail.me.com` → 993), for a host the user typed. */
export function knownPort(host: string, protocol: "imap" | "smtp"): number | undefined {
  const name = host.trim().toLowerCase();
  for (const p of [GMAIL, OUTLOOK, YAHOO, ICLOUD, AOL, FASTMAIL]) {
    if (protocol === "imap" && p.imapHost === name) return p.imapPort;
    if (protocol === "smtp" && p.smtpHost === name) return p.smtpPort;
  }
  return undefined;
}

async function lookupMx(domain: string): Promise<string[]> {
  const resolver = new dnsPromises.Resolver({ timeout: 3000, tries: 1 });
  return (await resolver.resolveMx(domain)).map((r) => r.exchange);
}

/**
 * The servers for `email`: a known mail domain first, else the provider its MX hosts name
 * (a custom domain on iCloud or Google Workspace). Null when neither is known or DNS fails.
 */
export async function detectMailPreset(
  email: string,
  resolveMx: (domain: string) => Promise<string[]> = lookupMx,
): Promise<MailPreset | null> {
  const domain = email.split("@")[1]?.trim().toLowerCase() ?? "";
  if (!domain) return null;
  const known = DOMAIN_PRESETS[domain];
  if (known) return known;
  if (REGIONAL_YAHOO.test(domain) && domain !== "yahoo.co.jp") return YAHOO;
  try {
    for (const mx of await resolveMx(domain)) {
      const preset = presetForMx(mx);
      if (preset) return preset;
    }
  } catch {
    // No MX or no answer: the user enters the servers under Advanced.
  }
  return null;
}

/** Strip Re:/Fwd: prefixes and lowercase for conversation grouping. */
export function threadKeyFor(subject: string | null | undefined): string {
  return (subject ?? "")
    .replace(/^\s*(re|fwd|fw)\s*:\s*/gi, "")
    .replace(/^\s*(re|fwd|fw)\s*:\s*/gi, "")
    .trim()
    .toLowerCase()
    .slice(0, 200);
}

// Every connection resolves and vets the host itself, then connects to that exact
// address (TLS still checks the certificate against the host name). The library
// never resolves the name again, so DNS can't switch to an internal address
// between the check and the connect.
const CONNECT_TIMEOUT_MS = 10_000;

async function imapClient(cfg: MailConfig): Promise<ImapFlow> {
  const user = cfg.username || cfg.email;
  const pinned = await resolvePublicMailHost(cfg.imapHost, cfg.imapPort);
  return new ImapFlow({
    host: pinned.address,
    servername: pinned.servername,
    port: cfg.imapPort,
    secure: cfg.imapSecure,
    // A wrong port or a silent server fails in seconds, not the driver's minutes-long default.
    connectionTimeout: CONNECT_TIMEOUT_MS,
    greetingTimeout: CONNECT_TIMEOUT_MS,
    // Without implicit TLS, refuse a server that doesn't offer STARTTLS instead of logging in
    // unencrypted (imapflow's default; a stripped STARTTLS line would expose the password).
    ...(cfg.imapSecure ? {} : { doSTARTTLS: true }),
    // XOAUTH2 when an access token is present, else password.
    auth: cfg.accessToken
      ? { user, accessToken: cfg.accessToken }
      : { user, pass: cfg.password ?? "" },
    logger: false,
  });
}

async function smtpTransport(cfg: MailConfig) {
  const user = cfg.username || cfg.email;
  const pinned = await resolvePublicMailHost(cfg.smtpHost, cfg.smtpPort);
  return nodemailer.createTransport({
    host: pinned.address,
    port: cfg.smtpPort,
    secure: cfg.smtpSecure,
    connectionTimeout: CONNECT_TIMEOUT_MS,
    greetingTimeout: CONNECT_TIMEOUT_MS,
    // Same for SMTP: nodemailer only upgrades when the server advertises STARTTLS.
    requireTLS: !cfg.smtpSecure,
    // SNI + certificate check against the name the user gave (also on STARTTLS).
    ...(pinned.servername ? { tls: { servername: pinned.servername } } : {}),
    auth: cfg.accessToken
      ? { type: "OAuth2", user, accessToken: cfg.accessToken }
      : { user, pass: cfg.password ?? "" },
  });
}

/**
 * A user-facing message for a failed IMAP/SMTP check. Never includes the driver's
 * text (addresses, ports, server banners); the details go to the server log only.
 */
function connectFailure(protocol: "IMAP" | "SMTP", err: unknown): Error {
  if (err instanceof MailHostRefusedError) return err;
  const e = (err ?? {}) as { authenticationFailed?: boolean; code?: string; message?: string };
  console.warn(`[mail] ${protocol} check failed:`, e.code ?? e.message ?? String(err));
  if (e.authenticationFailed || e.code === "EAUTH") {
    return new Error(`${protocol} login failed. Check your email address and app password.`);
  }
  return new Error(
    `Could not connect to the ${protocol} server. Check the host, port and security settings.`,
  );
}

/** Verify both IMAP login and SMTP login. Throws with a friendly, generic message. */
export async function verifyConnection(cfg: MailConfig): Promise<void> {
  const client = await imapClient(cfg);
  try {
    await client.connect();
  } catch (err) {
    throw connectFailure("IMAP", err);
  } finally {
    try { await client.logout(); } catch { /* ignore */ }
  }
  const transport = await smtpTransport(cfg);
  try {
    await transport.verify();
  } catch (err) {
    throw connectFailure("SMTP", err);
  }
}

/** Fetch the most recent `limit` messages from INBOX, parsed. */
export async function fetchRecent(cfg: MailConfig, limit = 30): Promise<ParsedMail[]> {
  const client = await imapClient(cfg);
  const out: ParsedMail[] = [];
  await client.connect();
  const lock = await client.getMailboxLock("INBOX");
  try {
    const mailbox = client.mailbox;
    const exists = mailbox && typeof mailbox !== "boolean" ? mailbox.exists : 0;
    if (!exists) return out;
    const start = Math.max(1, exists - limit + 1);
    for await (const msg of client.fetch(`${start}:*`, { uid: true, source: true })) {
      if (!msg.source) continue;
      try {
        const parsed = await simpleParser(msg.source as Buffer);
        const bodyText = parsed.text ?? null;
        const snippet = (bodyText ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
        out.push({
          uid: msg.uid ?? null,
          messageId: parsed.messageId ?? null,
          threadKey: threadKeyFor(parsed.subject),
          fromAddr: parsed.from?.text ?? null,
          toAddrs: Array.isArray(parsed.to) ? parsed.to.map((t) => t.text).join(", ") : parsed.to?.text ?? null,
          subject: parsed.subject ?? null,
          snippet,
          bodyText,
          bodyHtml: typeof parsed.html === "string" ? parsed.html : null,
          sentAt: parsed.date ?? null,
        });
      } catch {
        /* skip unparseable message */
      }
    }
  } finally {
    lock.release();
    try { await client.logout(); } catch { /* ignore */ }
  }
  // Newest first.
  return out.sort((a, b) => (b.sentAt?.getTime() ?? 0) - (a.sentAt?.getTime() ?? 0));
}

export interface OutgoingMail {
  to: string;
  subject: string;
  text?: string;
  html?: string;
  inReplyTo?: string;
  references?: string;
}

/** Send a message over SMTP from the connected account. Returns the Message-ID. */
export async function sendMail(cfg: MailConfig, mail: OutgoingMail): Promise<string> {
  const transport = await smtpTransport(cfg);
  const info = await transport.sendMail({
    from: cfg.email,
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    inReplyTo: mail.inReplyTo,
    references: mail.references,
  });
  return info.messageId ?? "";
}
