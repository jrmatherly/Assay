import { createHash } from "node:crypto";
import { db, emailAccounts, emailMessages, userJobs, jobs } from "@ever-hust/db";
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { classifyInboxEmail, type InboxClassification } from "@ever-hust/ai";
import { MAILBOX_SECRET_UNREADABLE, resolveMailConfig, type EmailAccountRow } from "./inbox";
import { GmailTokenError } from "./gmail-oauth";
import { fetchNewEnvelopes, fetchTextBodies, type MailEnvelope } from "./mail";
import { resolveThreadKey } from "./inbox-thread";
import { MailHostRefusedError } from "./mail-host-guard";
import { suggestStageFromEmail } from "./application-pipeline";
import { inDomain, isNonCompanyDomain, namesCompany, passesJobGate, senderDomain, urlDomain } from "./inbox-gate";
import {
  BODY_CHUNK_SIZE,
  BODY_MAX_BYTES,
  ENVELOPES_PER_RUN,
  FIRST_SYNC_LOOKBACK_DAYS,
  STORED_BODY_MAX_CHARS,
} from "./inbox-limits";

export interface JobMatch {
  id: number;
  name: string | null;
  domain: string | null;
}

/** The one job all matches point at, or null when there are none or several. */
function onlyJob(matches: JobMatch[]): number | null {
  const ids = new Set(matches.map((m) => m.id));
  return ids.size === 1 ? matches[0]!.id : null;
}

/**
 * Best-effort: link an email to one of the user's applied/saved jobs. Links
 * only when exactly one job matches: when two jobs match (two roles at the
 * same company, or two companies named in one email) nothing is linked.
 */
export function matchJob(
  candidates: JobMatch[],
  fromAddr: string | null,
  subject: string | null,
  body: string | null,
): number | null {
  const domain = senderDomain(fromAddr);
  if (domain) {
    // A job board or free-mail domain is never the company's: a saved LinkedIn
    // job's domain is linkedin.com, which every LinkedIn alert would match.
    const byDomain = candidates.filter(
      (c) => c.domain && !isNonCompanyDomain(c.domain) && inDomain(domain, c.domain),
    );
    // The sender is the company: when its domain fits several jobs, do not
    // fall back to the name, which would only guess between them.
    if (byDomain.length > 0) return onlyJob(byDomain);
  }
  const hay = `${fromAddr ?? ""} ${subject ?? ""} ${body ?? ""}`.toLowerCase();
  const byName = candidates.filter((c) => namesCompany(hay, c.name));
  return onlyJob(byName);
}

export interface SyncResult {
  fetched: number;
  stored: number;
  error?: string;
  /** A refused host or Gmail token, safe to show the user as is. */
  refusal?: { message: string; transient: boolean };
}


const LABEL_ERROR = "New mail could not be labelled. Assay will try again on the next sync.";
const AUTH_ERROR = "Mailbox sign-in failed. Check your app password, then reconnect.";
const UNREACHABLE_ERROR = "Assay could not reach your mail server. It will try again on the next sync.";
/** `email_messages.uid` is an int4; a larger UID is stored as null. */
const INT4_MAX = 2_147_483_647;

/**
 * The user's applied and saved companies, for the sender check and matchJob. The list decides
 * what is stored: mail from a company past the limit fails the check, and the watermark passes
 * it for good. So applied rows come first, then the most recently changed.
 */
export async function loadJobCandidates(userId: string): Promise<JobMatch[]> {
  const rows = await db
    .select({ id: jobs.id, name: jobs.companyName, url: jobs.companyUrl })
    .from(userJobs)
    .innerJoin(jobs, eq(userJobs.jobId, jobs.id))
    .where(and(eq(userJobs.userId, userId), inArray(userJobs.status, ["applied", "favorited"])))
    // "applied" sorts before "favorited".
    .orderBy(asc(userJobs.status), desc(userJobs.updatedAt))
    .limit(300);
  return rows.map((r) => ({ id: r.id, name: r.name, domain: urlDomain(r.url) }));
}

/** Postgres refuses NUL in text. */
function clean(text: string | null): string | null {
  return text === null ? null : text.replaceAll("\u0000", "");
}

/** A stand-in Message-ID with no UID in it, so it survives a UIDVALIDITY reset. */
function fallbackMessageId(env: MailEnvelope): string {
  const hash = createHash("sha256")
    .update(`${env.sentAt?.toISOString() ?? ""}|${env.fromAddr ?? ""}|${env.subject ?? ""}`)
    .digest("hex")
    .slice(0, 32);
  return `<no-message-id.${hash}@assay.invalid>`;
}

/** What may be logged of an error: a Drizzle error's message holds the inserted values. */
function errorCode(err: unknown): string {
  const e = err as { cause?: { code?: unknown }; name?: unknown } | null;
  return String(e?.cause?.code ?? e?.name ?? "unknown");
}

/** The cron orders accounts by updatedAt, so every run writes it first. */
async function touch(accountId: number): Promise<void> {
  await db.update(emailAccounts).set({ updatedAt: new Date() }).where(eq(emailAccounts.id, accountId)).catch(() => {});
}

/** Inserts one job mail. True when a new row was stored. A row the database refuses is logged and skipped. */
async function storeJobMail(
  userId: string,
  accountId: number,
  env: MailEnvelope,
  body: string,
  classification: InboxClassification | null,
  companies: JobMatch[],
): Promise<boolean> {
  try {
    const subject = clean(env.subject);
    const text = clean(body.slice(0, STORED_BODY_MAX_CHARS)) ?? "";
    const jobId = matchJob(companies, env.fromAddr, env.subject, body);
    // One id for the row and its thread key, so a reply to a message without a Message-ID joins its thread.
    const messageId = env.messageId ?? fallbackMessageId(env);
    const rows = await db
      .insert(emailMessages)
      .values({
        userId,
        accountId,
        uid: env.uid <= INT4_MAX ? env.uid : null,
        messageId: clean(messageId),
        threadKey: await resolveThreadKey(accountId, { ...env, messageId }),
        direction: "inbound",
        category: classification?.category ?? null,
        categoryConfidence: classification?.confidence ?? null,
        jobId,
        fromAddr: clean(env.fromAddr),
        replyTo: clean(env.replyTo),
        toAddrs: clean(env.toAddrs),
        subject,
        snippet: text.replace(/\s+/g, " ").trim().slice(0, 200),
        bodyText: text || null,
        inReplyTo: clean(env.inReplyTo),
        referencesHeader: clean(env.references.join(" ") || null),
        sentAt: env.sentAt,
        receivedAt: env.receivedAt,
      })
      .onConflictDoNothing()
      .returning({ id: emailMessages.id });
    if (rows.length === 0) return false;
    await suggestStageFromEmail(userId, jobId, rows[0]!.id, classification, env.receivedAt ?? env.sentAt ?? null);
    return true;
  } catch (err) {
    const code = errorCode(err);
    // Anything else (a timeout, a dropped connection) ends the run before the watermark passes this
    // message. A data error (class 22, 23) or a size limit (54) fails the same way on every run.
    if (!/^(22|23|54)[0-9A-Z]{3}$/.test(code)) throw err;
    console.warn(`[inbox-sync] account ${accountId} uid ${env.uid}: ${code}`);
    return false;
  }
}

/**
 * Walks new INBOX mail by UID from the account's watermark: reads headers, downloads the bodies
 * that pass the sender check, and stores what the classifier labels as job mail. Never moves an
 * application's stage. Never throws: records the account status and returns a summary. Shared by
 * the on-demand sync route and the background cron-sync. `deadline` is an epoch time in ms.
 */
export async function syncAccount(
  userId: string,
  account: EmailAccountRow,
  opts: { deadline?: number } = {},
): Promise<SyncResult> {
  // First, so a run the host kills (maxDuration) still sends this account to the back of the cron order.
  await touch(account.id);
  let cfg;
  try {
    cfg = await resolveMailConfig(account, "imap");
  } catch (err) {
    if (!(err instanceof MailHostRefusedError) && !(err instanceof GmailTokenError)) {
      // Anything else (a bad stored config, a decrypt failure): skip this run, never stop the caller's loop.
      const code = errorCode(err);
      console.warn(`[inbox-sync] account ${account.id}: config ${code}`);
      return { fetched: 0, stored: 0, error: code };
    }
    // A temporary DNS or Google failure must not park the account (cron only syncs
    // "connected" accounts); leave its status alone and retry next run. A refused host
    // or a Google token the user must replace parks it, with the reason shown.
    const refusal = { message: err.message, transient: err.transient };
    if (err.transient) {
      return { fetched: 0, stored: 0, error: err.message, refusal };
    }
    await db
      .update(emailAccounts)
      .set({ status: "error", lastError: err.message, updatedAt: new Date() })
      .where(eq(emailAccounts.id, account.id))
      .catch(() => {});
    return { fetched: 0, stored: 0, error: err.message, refusal };
  }
  if (!cfg) {
    if (!process.env.BYOK_ENCRYPTION_KEY) return { fetched: 0, stored: 0, error: "encryption not configured" };
    // The key is set, so the secret was saved under another key: only reconnecting heals it.
    await db
      .update(emailAccounts)
      .set({ status: "error", lastError: MAILBOX_SECRET_UNREADABLE, updatedAt: new Date() })
      .where(eq(emailAccounts.id, account.id))
      .catch(() => {});
    const refusal = { message: MAILBOX_SECRET_UNREADABLE, transient: false };
    return { fetched: 0, stored: 0, error: MAILBOX_SECRET_UNREADABLE, refusal };
  }

  const pastDeadline = () => opts.deadline !== undefined && Date.now() > opts.deadline;
  let fetched = 0;
  let stored = 0;
  // True once the headers are in: only a failure in the walk itself can be the deadline's close.
  let walking = false;
  // Set when the walk stopped before a message it could not label (decisions 6 and 7).
  let stop: { labelFailures?: number } | null = null;
  // Not guarded: it must land even when the watermark did not move.
  const finish = async (): Promise<SyncResult> => {
    await db
      .update(emailAccounts)
      .set({
        lastSyncedAt: new Date(),
        status: "connected",
        lastError: stop ? LABEL_ERROR : null,
        ...(stop?.labelFailures ? { labelFailures: stop.labelFailures } : {}),
        updatedAt: new Date(),
      })
      .where(eq(emailAccounts.id, account.id));
    return { fetched, stored, ...(stop ? { error: "classifier unavailable" } : {}) };
  };
  try {
    const companies = await loadJobCandidates(userId);
    const { uidValidity, envelopes } = await fetchNewEnvelopes(
      cfg,
      { uidValidity: account.uidValidity, lastUid: account.lastUid },
      ENVELOPES_PER_RUN,
      { deadline: opts.deadline },
    );
    fetched = envelopes.length;
    walking = true;
    // Mail received before this is deleted by the next cleanup, so it is passed like non-job mail
    // and never classified (mail moved back into INBOX keeps its old INTERNALDATE).
    const cutoff = Date.now() - FIRST_SYNC_LOOKBACK_DAYS * 24 * 60 * 60 * 1000;
    const sameMailbox = uidValidity === account.uidValidity;
    const startUid = sameMailbox ? account.lastUid : null;
    let watermark = startUid;

    // Guarded so an on-demand sync that overlaps the cron cannot move the watermark back.
    const saveWatermark = () =>
      db
        .update(emailAccounts)
        .set({ uidValidity, lastUid: watermark, ...(watermark !== startUid ? { labelFailures: 0 } : {}), updatedAt: new Date() })
        .where(
          and(
            eq(emailAccounts.id, account.id),
            or(
              sql`${emailAccounts.uidValidity} is distinct from ${uidValidity}`,
              isNull(emailAccounts.lastUid),
              watermark === null ? undefined : lt(emailAccounts.lastUid, watermark),
            ),
          ),
        );

    walk: for (let i = 0; i < envelopes.length; i += BODY_CHUNK_SIZE) {
      if (pastDeadline()) break;
      const chunk = envelopes.slice(i, i + BODY_CHUNK_SIZE);
      const passing = new Set(
        chunk.filter((e) => !(e.receivedAt && e.receivedAt.getTime() < cutoff) && passesJobGate(e, companies)),
      );
      const bodies = passing.size
        ? await fetchTextBodies(cfg, [...passing].map((e) => e.uid), BODY_MAX_BYTES, { deadline: opts.deadline })
        : new Map<number, string>();
      for (const env of chunk) {
        if (passing.has(env)) {
          if (pastDeadline()) break walk;
          const body = bodies.get(env.uid) ?? "";
          const result = await classifyInboxEmail({ from: env.fromAddr, subject: env.subject, body });
          if (result.kind === "failed") {
            // Runs in a row stuck on this message, this one included. An outage never counts.
            const failures = env === envelopes[0] && sameMailbox ? (account.labelFailures ?? 0) + 1 : 1;
            if (result.reason === "error") {
              stop = {};
              break walk;
            }
            if (failures < 3) {
              stop = { labelFailures: failures };
              break walk;
            }
            console.warn(`[inbox-sync] account ${account.id} uid ${env.uid}: skipped after 3 unparseable replies`);
          } else if (result.kind === "no-model" || result.classification.category !== "other") {
            const classification = result.kind === "labelled" ? result.classification : null;
            if (await storeJobMail(userId, account.id, env, body, classification, companies)) stored++;
          }
        }
        watermark = env.uid;
      }
      // A run killed after this point resumes from here.
      await saveWatermark();
    }
    await saveWatermark();
    return await finish();
  } catch (err) {
    // withInbox closes the connection at this same deadline, so a failure during the walk past it
    // is the walk's own deadline stop: the chunks saved so far stand. A connect or header fetch
    // that only fails at the deadline stays a failure, so a slow mailbox is not shown as synced.
    // If the final write fails too, fall through.
    if (walking && pastDeadline()) {
      try {
        return await finish();
      } catch {
        /* the catch-all below */
      }
    }
    // The connect-time host re-check can also hit a temporary DNS failure; like the
    // resolve step above, that must not park the account.
    if (err instanceof MailHostRefusedError && err.transient) {
      return { fetched: 0, stored: 0, error: err.message };
    }
    // lastError is returned to the client (publicAccount), so it never carries the driver's
    // text: that can hold addresses, ports and server banners.
    const parked =
      err instanceof MailHostRefusedError
        ? err.message
        : (err as { authenticationFailed?: unknown } | null)?.authenticationFailed === true
          ? AUTH_ERROR
          : null;
    if (parked) {
      await db
        .update(emailAccounts)
        .set({ status: "error", lastError: parked, updatedAt: new Date() })
        .where(eq(emailAccounts.id, account.id))
        .catch(() => {});
      return { fetched: 0, stored: 0, error: parked };
    }
    // A timeout, a dropped connection or a database error: the next run tries again.
    const code = errorCode(err);
    console.warn(`[inbox-sync] account ${account.id}: ${code}`);
    await db
      .update(emailAccounts)
      .set({ lastError: UNREACHABLE_ERROR, updatedAt: new Date() })
      .where(eq(emailAccounts.id, account.id))
      .catch(() => {});
    return { fetched: 0, stored: 0, error: code };
  }
}
