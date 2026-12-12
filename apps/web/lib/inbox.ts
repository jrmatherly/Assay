import { db, emailAccounts } from "@ever-hust/db";
import { eq } from "drizzle-orm";
import { decryptApiKey } from "@ever-hust/ai/crypto";
import type { MailConfig } from "./mail";
import { assertPublicMailHost } from "./mail-host-guard";
import { GMAIL_RECONNECT_MESSAGE, GmailTokenError, revokeGoogleToken } from "./gmail-oauth";

export type EmailAccountRow = typeof emailAccounts.$inferSelect;

/** Shown when a stored secret no longer decrypts although BYOK_ENCRYPTION_KEY is set (the key changed). */
export const MAILBOX_SECRET_UNREADABLE =
  "This mailbox's saved sign-in can no longer be read. Disconnect it and connect it again.";

/** Load the signed-in user's connected email account (raw row, incl. ciphertext). */
export async function loadAccount(userId: string): Promise<EmailAccountRow | null> {
  const rows = await db
    .select()
    .from(emailAccounts)
    .where(eq(emailAccounts.userId, userId))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Exchange a Google refresh token for a fresh access token (XOAUTH2). Throws GmailTokenError:
 * not transient when Google answers invalid_grant (the token was revoked, or expired 7 days
 * after consent while the OAuth app is in Testing) or the server no longer has Gmail OAuth set
 * up; transient for anything else (unreachable, 429, 5xx, a refusal of the server's own setup).
 */
export async function refreshGoogleAccessToken(refreshToken: string): Promise<string> {
  const clientId = process.env.GMAIL_INBOX_CLIENT_ID;
  const clientSecret = process.env.GMAIL_INBOX_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new GmailTokenError(
      "Gmail one-click connect is no longer set up on this server. Disconnect and connect with an app password.",
      false,
    );
  }
  let res: Response;
  try {
    res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });
  } catch {
    throw new GmailTokenError("Couldn't reach Google to refresh the Gmail connection. Try again shortly.", true);
  }
  if (res.status === 429 || res.status >= 500) {
    throw new GmailTokenError("Google couldn't refresh the Gmail connection right now. Try again shortly.", true);
  }
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (res.ok && json.access_token) return json.access_token;
  // invalid_grant is the user's token (revoked, or expired in Testing): only reconnecting heals
  // it. Anything else, invalid_client above all, is this server's setup: parking every Gmail
  // account and asking each user to reconnect would not help, so log it and retry later.
  if (json.error === "invalid_grant") throw new GmailTokenError(GMAIL_RECONNECT_MESSAGE, false);
  console.error(`[inbox] Google token refresh refused: HTTP ${res.status} ${json.error ?? "no error code"}`);
  throw new GmailTokenError("Google couldn't refresh the Gmail connection right now. Try again shortly.", true);
}

/**
 * Build a usable MailConfig from a stored account. For password accounts decrypts
 * the app password; for OAuth (Gmail) accounts decrypts the refresh token and
 * mints a fresh access token. Returns null when a secret can't be decrypted (encryption
 * key missing). Throws GmailTokenError when Google won't refresh an OAuth account's
 * token (see refreshGoogleAccessToken). Throws MailHostRefusedError when the
 * stored IMAP/SMTP host or port is not a public mail endpoint (rows saved before
 * that check existed), before any secret is decrypted or any connection is made.
 *
 * `protocol` names the server the caller will actually contact: "imap" for sync,
 * "smtp" for sending, "both" (default) checks each. A bad endpoint on the server
 * that is not used must not block the one that is. This is an early check only:
 * lib/mail.ts checks again at connect time and connects to the vetted address.
 */
export async function resolveMailConfig(
  account: EmailAccountRow,
  protocol: "imap" | "smtp" | "both" = "both",
): Promise<MailConfig | null> {
  if (protocol !== "smtp") await assertPublicMailHost(account.imapHost, account.imapPort);
  if (protocol !== "imap") await assertPublicMailHost(account.smtpHost, account.smtpPort);

  const base = {
    email: account.email,
    username: account.username,
    imapHost: account.imapHost,
    imapPort: account.imapPort,
    imapSecure: account.imapSecure,
    smtpHost: account.smtpHost,
    smtpPort: account.smtpPort,
    smtpSecure: account.smtpSecure,
  };

  if (account.authType === "oauth") {
    if (!account.oauthRefreshTokenEnc) return null;
    const refresh = decryptApiKey(account.oauthRefreshTokenEnc);
    if (!refresh) return null;
    const accessToken = await refreshGoogleAccessToken(refresh);
    return { ...base, accessToken };
  }

  if (!account.passwordEnc) return null;
  const password = decryptApiKey(account.passwordEnc);
  if (password === null) return null;
  return { ...base, password };
}

/** Revoke an OAuth account's Google refresh token, when it decrypts. Never throws. */
export async function revokeStoredGoogleToken(account: EmailAccountRow): Promise<void> {
  if (account.authType !== "oauth" || !account.oauthRefreshTokenEnc) return;
  const token = decryptApiKey(account.oauthRefreshTokenEnc);
  if (token) await revokeGoogleToken(token);
}

/** Public, secret-free view of an account for the client. */
export function publicAccount(account: EmailAccountRow) {
  return {
    connected: true,
    email: account.email,
    authType: account.authType,
    imapHost: account.imapHost,
    smtpHost: account.smtpHost,
    status: account.status,
    lastError: account.lastError,
    lastSyncedAt: account.lastSyncedAt,
  };
}
