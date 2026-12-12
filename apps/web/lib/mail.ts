import { ImapFlow, type MailboxLockObject, type MessageAddressObject } from "imapflow";
import nodemailer from "nodemailer";
import { simpleParser } from "mailparser";
import { htmlToText } from "html-to-text";
import { promises as dnsPromises } from "node:dns";
import { MailHostRefusedError, resolvePublicMailHost } from "./mail-host-guard";
import { YAHOO_MAIL_DOMAIN } from "./mail-domains";
import { FIRST_SYNC_LOOKBACK_DAYS } from "./inbox-limits";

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

export interface MailEnvelope {
  uid: number;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  fromAddr: string | null;
  replyTo: string | null;
  toAddrs: string | null;
  subject: string | null;
  sentAt: Date | null;
  /** IMAP INTERNALDATE: when the user's mail server received it, which no sender can set. */
  receivedAt: Date | null;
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
  if (YAHOO_MAIL_DOMAIN.test(domain)) return YAHOO;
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

// Every connection resolves and vets the host itself, then connects to that exact
// address (TLS still checks the certificate against the host name). The library
// never resolves the name again, so DNS can't switch to an internal address
// between the check and the connect.
const CONNECT_TIMEOUT_MS = 10_000;

// shortcut: matches imapflow 1.7.8's throttle log text; re-check on the 2.x upgrade (2.x throws instead).
const THROTTLE_LOGS = new Set(["Throttling detected", "Retrying throttled request with exponential backoff"]);

// Reports a throttle and nothing else: imapflow's log entries can carry server text. Every level is
// defined because imapflow writes an entry to the console when the logger lacks `error` or `fatal`.
function throttleLogger(onThrottle: () => void) {
  const none = () => {};
  return {
    trace: none,
    debug: none,
    info: none,
    warn: (entry?: { msg?: unknown }) => {
      if (typeof entry?.msg === "string" && THROTTLE_LOGS.has(entry.msg)) onThrottle();
    },
    error: none,
    fatal: none,
  };
}

async function imapClient(cfg: MailConfig, onThrottle?: () => void): Promise<ImapFlow> {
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
    socketTimeout: 60_000,
    // Without implicit TLS, refuse a server that doesn't offer STARTTLS instead of logging in
    // unencrypted (imapflow's default; a stripped STARTTLS line would expose the password).
    ...(cfg.imapSecure ? {} : { doSTARTTLS: true }),
    // XOAUTH2 when an access token is present, else password.
    auth: cfg.accessToken
      ? { user, accessToken: cfg.accessToken }
      : { user, pass: cfg.password ?? "" },
    logger: onThrottle ? throttleLogger(onThrottle) : false,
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

const LOGOUT_TIMEOUT_MS = 5_000;

/** An epoch time in ms after which an open IMAP connection is closed. */
export interface MailDeadline {
  deadline?: number;
}

/**
 * Runs `fn` with INBOX selected and locked. Driver errors propagate unchanged (callers read
 * `authenticationFailed`); the lock is released if taken and the client always logs out.
 * At `deadline` the connection is closed, which fails the pending command: socketTimeout
 * alone lets a server that sends a byte a minute hold the run past its limit.
 */
async function withInbox<T>(
  cfg: MailConfig,
  fn: (client: ImapFlow) => Promise<T>,
  { deadline, onThrottle }: MailDeadline & { onThrottle?: () => void } = {},
): Promise<T> {
  const client = await imapClient(cfg, onThrottle);
  const timer = deadline === undefined ? undefined : setTimeout(() => client.close(), Math.max(0, deadline - Date.now()));
  let lock: MailboxLockObject | undefined;
  try {
    await client.connect();
    lock = await client.getMailboxLock("INBOX");
    return await fn(client);
  } finally {
    lock?.release();
    // The deadline timer stays armed through LOGOUT, which a server can stall too; without a deadline, LOGOUT gets its own.
    const logoutTimer = setTimeout(() => client.close(), LOGOUT_TIMEOUT_MS);
    try {
      await client.logout();
    } catch {
      /* ignore */
    } finally {
      clearTimeout(timer);
      clearTimeout(logoutTimer);
    }
  }
}

function formatAddress(a: MessageAddressObject): string | null {
  if (!a.address) return a.name || null;
  return a.name ? `${a.name} <${a.address}>` : a.address;
}

function formatAddresses(list: MessageAddressObject[] | undefined): string | null {
  const out = (list ?? []).map(formatAddress).filter((a): a is string => !!a);
  return out.length ? out.join(", ") : null;
}

// imapflow keeps the raw header string when a date does not parse, despite its Date type.
function validDate(value: unknown): Date | null {
  return value instanceof Date && !Number.isNaN(value.getTime()) ? value : null;
}

/** The `<...>` ids of a raw `References:` header, in order. */
function parseReferences(raw: Buffer | undefined): string[] {
  if (!raw) return [];
  const value = raw.toString("utf8").replace(/^references:/i, "").replace(/\r?\n[ \t]+/g, " ");
  return value.match(/<[^<>\s]+>/g) ?? [];
}

/**
 * Headers of new INBOX mail, by UID. A first sync (no watermark, or UIDVALIDITY changed)
 * takes the newest `max` of the last FIRST_SYNC_LOOKBACK_DAYS; a later one the lowest `max`
 * above `since.lastUid`, so a backlog is walked in order over several runs.
 */
export async function fetchNewEnvelopes(
  cfg: MailConfig,
  since: { uidValidity: string | null; lastUid: number | null },
  max: number,
  opts: MailDeadline = {},
): Promise<{ uidValidity: string; envelopes: MailEnvelope[] }> {
  return withInbox(cfg, async (client) => {
    const mailbox = client.mailbox;
    if (!mailbox) throw new Error("INBOX is not selected");
    const uidValidity = String(mailbox.uidValidity);
    const lastUid = since.uidValidity === uidValidity ? since.lastUid : null;

    let uids: number[];
    if (lastUid === null) {
      const after = new Date(Date.now() - FIRST_SYNC_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
      uids = ((await client.search({ since: after }, { uid: true })) || []).sort((a, b) => a - b);
      uids = uids.slice(Math.max(0, uids.length - max));
    } else {
      // IMAP answers `n:*` with the last message when n is past the end, so filter.
      const found = (await client.search({ uid: `${lastUid + 1}:*` }, { uid: true })) || [];
      uids = found.filter((u) => u > lastUid).sort((a, b) => a - b).slice(0, max);
    }
    if (!uids.length) return { uidValidity, envelopes: [] };

    const envelopes: MailEnvelope[] = [];
    const query = { uid: true, envelope: true, internalDate: true, headers: ["references"] };
    for await (const msg of client.fetch(uids, query, { uid: true })) {
      const env = msg.envelope ?? {};
      envelopes.push({
        uid: msg.uid,
        // An empty id would skip the sync's fallback key, and the unique index would drop the next one.
        messageId: env.messageId?.trim() || null,
        inReplyTo: env.inReplyTo ?? null,
        references: parseReferences(msg.headers),
        fromAddr: env.from?.[0] ? formatAddress(env.from[0]) : null,
        replyTo: env.replyTo?.[0] ? formatAddress(env.replyTo[0]) : null,
        toAddrs: formatAddresses(env.to),
        subject: env.subject ?? null,
        sentAt: validDate(env.date) ?? validDate(msg.internalDate),
        receivedAt: validDate(msg.internalDate),
      });
    }
    return { uidValidity, envelopes: envelopes.sort((a, b) => a.uid - b.uid) };
  }, opts);
}

/**
 * Plain-text bodies for `uids`, each downloaded up to `maxBytes` and cut to `maxBytes`
 * characters, HTML converted to text. A message that fails to parse, has no text or that the
 * server refuses to fetch is left out, and so is one the server leaves out of its answer. When
 * the server throttled this call and left a message out, throws instead, so a throttle never
 * reads as "no body".
 */
export async function fetchTextBodies(
  cfg: MailConfig,
  uids: number[],
  maxBytes: number,
  opts: MailDeadline = {},
): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!uids.length) return out;
  let throttled = false;
  return withInbox(cfg, async (client) => {
    const answered = new Set<number>();
    const read = async (set: number[]) => {
      for await (const msg of client.fetch(set, { uid: true, source: { maxLength: maxBytes } }, { uid: true })) {
        answered.add(msg.uid);
        if (!msg.source) continue;
        try {
          const parsed = await simpleParser(msg.source);
          // mailparser converts HTML only for a single-part message; a multipart one with no text
          // part has `text` unset, and job mail is often HTML-only. Same depth limit mailparser uses.
          const text =
            parsed.text ||
            (typeof parsed.html === "string" ? htmlToText(parsed.html, { limits: { maxDepth: 1000 } }) : "");
          if (text) out.set(msg.uid, text.slice(0, maxBytes));
        } catch {
          /* skip unparseable message */
        }
      }
    };
    // imapflow rejects the whole FETCH when the server answers NO or BAD, often over one message it
    // cannot serve, which would fail this chunk on every run. A response status means the server
    // answered, so read one by one and leave out what it refuses; a connection error or a throttle
    // (which also carries a status, and has no ETHROTTLE code when it names no backoff) still throws.
    const refused = (err: unknown) => {
      const e = err as { responseStatus?: unknown; responseText?: unknown; code?: unknown } | null;
      return !!e?.responseStatus && e.code !== "ETHROTTLE" && !/throttl/i.test(String(e.responseText ?? ""));
    };
    try {
      await read(uids);
    } catch (err) {
      if (!refused(err)) throw err;
      for (const uid of uids.filter((u) => !answered.has(u))) {
        await read([uid]).catch((e: unknown) => {
          if (!refused(e)) throw e;
          answered.add(uid);
        });
      }
    }
    // imapflow ends a FETCH it gave up retrying after a throttle with no rows and no error. A message
    // the server leaves out without a throttle (expunged, or one it never serves) is judged on its
    // headers, or it would hold the mailbox for good.
    const missing = uids.filter((u) => !answered.has(u)).length;
    if (missing && throttled) {
      throw Object.assign(new Error(`IMAP FETCH throttled, ${missing} message(s) not returned`), { name: "MailFetchThrottled" });
    }
    if (missing) console.warn(`[mail] body fetch: ${missing} message(s) not returned`);
    return out;
  }, { ...opts, onThrottle: () => { throttled = true; } });
}

export interface OutgoingMail {
  to: string;
  subject: string;
  text?: string;
  html?: string;
  inReplyTo?: string;
  /** Message-IDs, oldest first; nodemailer joins them with spaces. */
  references?: string[];
}

/**
 * Send a message over SMTP from the connected account. The message is built once and those
 * exact bytes are sent, so `raw` is what the recipient got and `messageId` is the header in it
 * (the SMTP transport's own info.messageId is not in a raw send's message).
 */
export async function sendMail(cfg: MailConfig, mail: OutgoingMail): Promise<{ messageId: string; raw: Buffer }> {
  const transport = await smtpTransport(cfg);
  const built = await nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" }).sendMail({
    from: cfg.email,
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    inReplyTo: mail.inReplyTo,
    references: mail.references,
  });
  const raw = built.message as Buffer; // `buffer: true` makes it a Buffer, not a stream
  await transport.sendMail({ envelope: built.envelope, raw });
  return { messageId: built.messageId, raw };
}

/** Hosts whose providers file SMTP mail in Sent themselves, so an appended copy would be a duplicate. */
export const SMTP_SAVES_SENT: readonly string[] = ["smtp.gmail.com", "smtp.googlemail.com", "smtp.office365.com", "smtp-mail.outlook.com"];

/** Save `raw` in the account's \Sent mailbox. False when skipped or the server marks no mailbox \Sent. */
export async function appendToSent(cfg: MailConfig, raw: Buffer): Promise<boolean> {
  if (SMTP_SAVES_SENT.includes(cfg.smtpHost.toLowerCase())) return false;
  return withInbox(cfg, async (client) => {
    const sent = (await client.list()).find((box) => box.specialUse === "\\Sent");
    if (!sent) return false;
    await client.append(sent.path, raw, ["\\Seen"]);
    return true;
  }, { deadline: Date.now() + 15_000 });
}
