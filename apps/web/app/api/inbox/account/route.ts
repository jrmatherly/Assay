import { db, applications, emailAccounts } from "@ever-hust/db";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { NextResponse } from "next/server";
import { encryptApiKey } from "@ever-hust/ai/crypto";
import { requireNonGuestUser, requireSessionUser } from "../../../../lib/get-session-user";
import { applyRateLimit } from "../../../../lib/rate-limit";
import { apiSuccess, apiBadRequest, apiError, isJsonObject, safeJsonParse } from "../../../../lib/api-response";
import { loadAccount, publicAccount, revokeStoredGoogleToken } from "../../../../lib/inbox";
import { mailAddressSchema } from "../../../../lib/api-schemas";
import { detectMailPreset, knownPort, verifyConnection, type MailConfig } from "../../../../lib/mail";
import { assertPublicMailHost, MailHostRefusedError } from "../../../../lib/mail-host-guard";

export const maxDuration = 30;

/** GET — the connected account (no secrets), or { connected: false }. */
export async function GET() {
  let user;
  try {
    user = await requireNonGuestUser();
  } catch (response) {
    return response as NextResponse;
  }
  const rl = applyRateLimit(user.id, "authenticated");
  if (rl) return rl;

  const account = await loadAccount(user.id);
  return apiSuccess(account ? publicAccount(account) : { connected: false });
}

/** POST — connect (or replace) an account. Verifies IMAP+SMTP before saving. */
export async function POST(req: Request) {
  let user;
  try {
    user = await requireNonGuestUser();
  } catch (response) {
    return response as NextResponse;
  }
  const rl = applyRateLimit(user.id, "inboxConnect");
  if (rl) return rl;

  const jsonResult = await safeJsonParse(req);
  if (!jsonResult.ok) return jsonResult.response;
  if (!isJsonObject(jsonResult.data)) {
    return apiBadRequest("Request body must be a JSON object");
  }
  const b = jsonResult.data;

  // The address becomes the From header: a CR LF or a list in it would add recipients.
  const parsedEmail = mailAddressSchema.safeParse(b.email);
  const password = typeof b.password === "string" ? b.password : "";
  if (typeof b.email !== "string" || !b.email.trim() || !password) {
    return apiBadRequest("Email and password (app password) are required");
  }
  if (!parsedEmail.success) return apiBadRequest(parsedEmail.error.issues[0]?.message ?? "Enter one valid email address");
  const email = parsedEmail.data;

  const imapHostIn = typeof b.imapHost === "string" ? b.imapHost.trim() : "";
  const smtpHostIn = typeof b.smtpHost === "string" ? b.smtpHost.trim() : "";
  // A detected port goes only with its detected host. A typed host gets its provider's port when
  // it is a known one (smtp.mail.me.com answers only on 587), else the default.
  const preset = imapHostIn && smtpHostIn ? null : await detectMailPreset(email);
  const imapPreset = imapHostIn ? undefined : preset;
  const smtpPreset = smtpHostIn ? undefined : preset;
  const imapPort = Number(b.imapPort) || imapPreset?.imapPort || knownPort(imapHostIn, "imap") || 993;
  const smtpPort = Number(b.smtpPort) || smtpPreset?.smtpPort || knownPort(smtpHostIn, "smtp") || 465;
  const cfg: MailConfig = {
    email,
    username: (typeof b.username === "string" && b.username.trim()) || email,
    password,
    imapHost: imapHostIn || imapPreset?.imapHost || "",
    imapPort,
    // Implicit TLS except on the STARTTLS ports (IMAP 143; SMTP 587, 2525), where the
    // client upgrades after connecting. A TLS handshake on 587 fails, so the port decides.
    imapSecure: typeof b.imapSecure === "boolean" ? b.imapSecure : imapPort !== 143,
    smtpHost: smtpHostIn || smtpPreset?.smtpHost || "",
    smtpPort,
    smtpSecure: typeof b.smtpSecure === "boolean" ? b.smtpSecure : smtpPort === 465,
  };
  if (!cfg.imapHost || !cfg.smtpHost) {
    return apiBadRequest(
      "Couldn't auto-detect your provider's mail servers. Please enter the IMAP and SMTP host.",
    );
  }

  // Refuse internal hosts / non-mail ports before any connection is attempted, so
  // the server can't be used to probe the network it runs in.
  try {
    await assertPublicMailHost(cfg.imapHost, cfg.imapPort);
    await assertPublicMailHost(cfg.smtpHost, cfg.smtpPort);
  } catch (err) {
    if (err instanceof MailHostRefusedError) return apiBadRequest(err.message);
    return apiBadRequest("Could not connect to your mailbox");
  }

  // Verify credentials before storing them.
  try {
    await verifyConnection(cfg);
  } catch (err) {
    return apiBadRequest(err instanceof Error ? err.message : "Could not connect to your mailbox");
  }
  // Read before the upsert overwrites it: a Gmail account this replaces gets its token revoked.
  const previous = await loadAccount(user.id);

  let passwordEnc: string;
  try {
    passwordEnc = encryptApiKey(password);
  } catch {
    return apiError("Email connection is not configured on the server (missing encryption key).");
  }

  try {
    await db
      .insert(emailAccounts)
      .values({
        userId: user.id,
        email: cfg.email,
        username: cfg.username,
        authType: "password",
        passwordEnc,
        oauthRefreshTokenEnc: null,
        imapHost: cfg.imapHost,
        imapPort: cfg.imapPort,
        imapSecure: cfg.imapSecure,
        smtpHost: cfg.smtpHost,
        smtpPort: cfg.smtpPort,
        smtpSecure: cfg.smtpSecure,
        status: "connected",
        lastError: null,
        updatedAt: new Date(),
        // A reconnect may be another mailbox: start it with a first sync.
        uidValidity: null,
        lastUid: null,
        labelFailures: null,
      })
      .onConflictDoUpdate({
        target: emailAccounts.userId,
        set: {
          email: cfg.email,
          username: cfg.username,
          authType: "password",
          passwordEnc,
          oauthRefreshTokenEnc: null,
          imapHost: cfg.imapHost,
          imapPort: cfg.imapPort,
          imapSecure: cfg.imapSecure,
          smtpHost: cfg.smtpHost,
          smtpPort: cfg.smtpPort,
          smtpSecure: cfg.smtpSecure,
          status: "connected",
          lastError: null,
          updatedAt: new Date(),
          uidValidity: null,
          lastUid: null,
          labelFailures: null,
        },
      });
    if (previous) await revokeStoredGoogleToken(previous);
    const account = await loadAccount(user.id);
    return apiSuccess(account ? publicAccount(account) : { connected: true });
  } catch (err) {
    console.error("[api/inbox/account] save failed:", err instanceof Error ? err.message : err);
    return apiError("Failed to save the email account");
  }
}

/** DELETE — disconnect (removes the account + its messages via cascade). */
export async function DELETE() {
  let user;
  try {
    user = await requireSessionUser();
  } catch (response) {
    return response as NextResponse;
  }
  const rl = applyRateLimit(user.id, "authenticated");
  if (rl) return rl;

  try {
    const account = await loadAccount(user.id);
    if (account) await revokeStoredGoogleToken(account);
    await db.delete(emailAccounts).where(eq(emailAccounts.userId, user.id));
    // The foreign key nulled the email id of a pending suggestion; its stage goes too.
    await db
      .update(applications)
      .set({ suggestedStage: null })
      .where(
        and(
          eq(applications.userId, user.id),
          isNull(applications.suggestedEmailId),
          isNotNull(applications.suggestedStage),
        ),
      );
    return apiSuccess({ connected: false });
  } catch (err) {
    console.error("[api/inbox/account] delete failed:", err instanceof Error ? err.message : err);
    return apiError("Failed to disconnect");
  }
}
