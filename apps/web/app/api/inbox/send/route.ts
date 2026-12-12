import { db, emailMessages } from "@ever-hust/db";
import { and, eq } from "drizzle-orm";
import { after, type NextResponse } from "next/server";
import { requireNonGuestUser } from "../../../../lib/get-session-user";
import { applyRateLimit } from "../../../../lib/rate-limit";
import { apiSuccess, apiBadRequest, apiError, isJsonObject, safeJsonParse } from "../../../../lib/api-response";
import { loadAccount, MAILBOX_SECRET_UNREADABLE, resolveMailConfig } from "../../../../lib/inbox";
import { appendToSent, sendMail } from "../../../../lib/mail";
import { normId, resolveThreadKey } from "../../../../lib/inbox-thread";
import { inboxSendSchema } from "../../../../lib/api-schemas";
import { MailHostRefusedError } from "../../../../lib/mail-host-guard";
import { GmailTokenError } from "../../../../lib/gmail-oauth";

export const maxDuration = 30;

/** The newest References ids a reply carries. */
const MAX_REFERENCES = 20;

/** One `<id>` that cannot add a header, and not plan 1's fallback key, which no other mail server knows. */
function isSendableId(id: string): boolean {
  return /^<[^<>\s]{1,250}>$/.test(id) && !id.endsWith("@assay.invalid>");
}

/** POST — send an email (new or reply) from the connected account; store it. */
export async function POST(req: Request) {
  let user;
  try {
    user = await requireNonGuestUser();
  } catch (response) {
    return response as NextResponse;
  }
  const rl = applyRateLimit(user.id, "inboxSend");
  if (rl) return rl;

  const jsonResult = await safeJsonParse(req);
  if (!jsonResult.ok) return jsonResult.response;
  if (!isJsonObject(jsonResult.data)) {
    return apiBadRequest("Request body must be a JSON object");
  }
  const parsed = inboxSendSchema.safeParse(jsonResult.data);
  if (!parsed.success) return apiBadRequest(parsed.error.issues[0]?.message ?? "Invalid request body");
  const { to, subject, body: text, replyToMessageId } = parsed.data;
  // Rich HTML from the composer; ignore empty TipTap output.
  const rawHtml = parsed.data.html ?? "";
  const html = rawHtml && rawHtml.replace(/<[^>]*>/g, "").trim() ? rawHtml : undefined;

  // Reply headers come from the stored message being answered, never from the client.
  let parent: { messageId: string | null; referencesHeader: string | null; threadKey: string | null } | undefined;
  if (replyToMessageId !== undefined) {
    [parent] = await db
      .select({ messageId: emailMessages.messageId, referencesHeader: emailMessages.referencesHeader, threadKey: emailMessages.threadKey })
      .from(emailMessages)
      .where(and(eq(emailMessages.id, replyToMessageId), eq(emailMessages.userId, user.id)))
      .limit(1);
    if (!parent) return apiBadRequest("That message is not in your inbox");
  }
  const parentId = normId(parent?.messageId ?? "");
  const inReplyTo = isSendableId(parentId) ? parentId : undefined;
  const parentIds = parent ? [...(parent.referencesHeader ?? "").split(/\s+/), parentId] : [];
  const references = parentIds.map(normId).filter(isSendableId).slice(-MAX_REFERENCES);

  const account = await loadAccount(user.id);
  if (!account) return apiError("No email account connected", 400);
  let cfg;
  try {
    cfg = await resolveMailConfig(account, "smtp");
  } catch (err) {
    if (err instanceof MailHostRefusedError || err instanceof GmailTokenError) {
      return err.transient ? apiError(err.message, 503) : apiBadRequest(err.message);
    }
    throw err;
  }
  if (!cfg) {
    if (process.env.BYOK_ENCRYPTION_KEY) return apiBadRequest(MAILBOX_SECRET_UNREADABLE);
    return apiError("Email encryption is not configured on the server.", 500);
  }

  let sent;
  try {
    sent = await sendMail(cfg, {
      to,
      subject: subject || "(no subject)",
      text,
      html,
      ...(inReplyTo && { inReplyTo }),
      ...(references.length > 0 && { references }),
    });
  } catch (err) {
    // sendMail re-checks the host at connect time (DNS may have changed since).
    if (err instanceof MailHostRefusedError) {
      return err.transient ? apiError(err.message, 503) : apiBadRequest(err.message);
    }
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[api/inbox/send] failed:", msg);
    return apiError("Failed to send the email. Check your SMTP settings.");
  }
  const { messageId, raw } = sent;

  // Sync reads INBOX only, so this copy never comes back as a new row.
  after(() =>
    appendToSent(cfg, raw).catch((err: unknown) => {
      // The code only: a driver message can hold addresses.
      console.error("[api/inbox/send] Sent copy not saved:", errorCode(err));
    }),
  );

  // The mail is gone, so a storage failure must not tell the user it failed (a retry sends it twice).
  try {
    const threadKey =
      parent?.threadKey ||
      (await resolveThreadKey(account.id, { messageId: messageId || null, inReplyTo: inReplyTo ?? null, references }).catch(() => null));
    await db.insert(emailMessages).values({
      userId: user.id,
      accountId: account.id,
      messageId: messageId || `sent-${Date.now()}-${account.id}`,
      inReplyTo: inReplyTo ?? null,
      referencesHeader: references.length > 0 ? references.join(" ") : null,
      threadKey,
      direction: "outbound",
      fromAddr: cfg.email,
      toAddrs: to,
      subject: subject || "(no subject)",
      snippet: text.replace(/\s+/g, " ").trim().slice(0, 200),
      bodyText: text,
      bodyHtml: html ?? null,
      sentAt: new Date(),
      seen: true,
    });
  } catch (err) {
    // The code only: a DrizzleQueryError's message holds the row's values.
    console.error("[api/inbox/send] sent but not stored:", errorCode(err));
  }
  return apiSuccess({ sent: true });
}

function errorCode(err: unknown): string | undefined {
  const e = err as { cause?: { code?: string }; code?: string; name?: string } | null;
  return e?.cause?.code ?? e?.code ?? e?.name;
}
