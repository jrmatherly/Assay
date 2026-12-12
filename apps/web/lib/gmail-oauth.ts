import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Gmail one-click connect via OAuth2 (XOAUTH2 for IMAP/SMTP). Server-only.
 * Dormant unless GMAIL_INBOX_CLIENT_ID/SECRET are set. The `mail.google.com`
 * scope is a Google "restricted" scope. In the OAuth app's Testing status it works
 * for up to 100 test users without verification, but Google expires each refresh
 * token 7 days after consent, so the user must reconnect weekly. Leaving Testing
 * for more users needs restricted-scope verification (a CASA assessment).
 */
const SCOPES = ["https://mail.google.com/", "openid", "email"];

/** Google would not mint an access token for a Gmail (OAuth) inbox account. */
export class GmailTokenError extends Error {
  /**
   * True when a retry may work (Google unreachable or failing); false when the user must
   * reconnect, so a caller may mark the account broken only then.
   */
  readonly transient: boolean;

  constructor(message: string, transient: boolean) {
    super(message);
    this.name = "GmailTokenError";
    this.transient = transient;
  }
}

export const GMAIL_RECONNECT_MESSAGE =
  "Google ended this Gmail connection. Choose Reconnect with Google on the Inbox page.";

export function gmailOauthConfigured(): boolean {
  return Boolean(process.env.GMAIL_INBOX_CLIENT_ID && process.env.GMAIL_INBOX_CLIENT_SECRET);
}

// Through a parameter: Next inlines a literal read of a NEXT_PUBLIC_ variable at build, and the image is
// built once for many hosts (.claude/rules/env-startup.md).
function runtimeEnv(name: string): string | undefined {
  return process.env[name];
}

function redirectUri(): string {
  const base = runtimeEnv("NEXT_PUBLIC_APP_URL") ?? "http://localhost:8443";
  return `${base.replace(/\/$/, "")}/api/inbox/oauth/google/callback`;
}

function stateSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set");
  return secret;
}

/** How long a consent link stays valid. */
export const STATE_MAX_AGE_MS = 10 * 60 * 1000;
/** Tolerated clock skew for a state issued "in the future". */
const STATE_CLOCK_SKEW_MS = 60 * 1000;

/**
 * Sign `userId.issuedAt.nonce` into a state token: `userId.issuedAt.nonce.mac`.
 * The callback also requires the signed-in session to match the userId, so a
 * consent link forwarded to someone else cannot link their mailbox to this account.
 */
export function signState(userId: string, now: number = Date.now()): string {
  const payload = `${userId}.${now}.${randomBytes(16).toString("hex")}`;
  const mac = createHmac("sha256", stateSecret()).update(payload).digest("hex");
  return `${payload}.${mac}`;
}

/** Verify a state token (MAC and age) and return the userId, or null. */
export function verifyState(state: string, now: number = Date.now()): string | null {
  const parts = state.split(".");
  // userId may itself contain dots: the last three segments are issuedAt, nonce, mac.
  if (parts.length < 4) return null;
  const mac = parts.pop() as string;
  const nonce = parts.pop() as string;
  const issuedAtRaw = parts.pop() as string;
  const userId = parts.join(".");
  if (!userId || !nonce || !/^\d{1,15}$/.test(issuedAtRaw)) return null;
  if (!process.env.BETTER_AUTH_SECRET) return null;

  const payload = `${userId}.${issuedAtRaw}.${nonce}`;
  const expected = createHmac("sha256", stateSecret()).update(payload).digest("hex");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  const age = now - Number(issuedAtRaw);
  if (age > STATE_MAX_AGE_MS || age < -STATE_CLOCK_SKEW_MS) return null;
  return userId;
}

export function buildAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.GMAIL_INBOX_CLIENT_ID ?? "",
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

function emailFromIdToken(idToken?: string): string | null {
  if (!idToken) return null;
  try {
    const payload = idToken.split(".")[1];
    if (!payload) return null;
    const json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return typeof json.email === "string" ? json.email : null;
  } catch {
    return null;
  }
}

/** Exchange an authorization code for tokens + the connected Gmail address. */
export async function exchangeCode(
  code: string,
): Promise<{ refreshToken: string; accessToken: string; email: string } | null> {
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.GMAIL_INBOX_CLIENT_ID ?? "",
        client_secret: process.env.GMAIL_INBOX_CLIENT_SECRET ?? "",
        code,
        redirect_uri: redirectUri(),
        grant_type: "authorization_code",
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      id_token?: string;
    };
    // refresh_token is only returned on first consent — prompt=consent forces it.
    if (!json.access_token || !json.refresh_token) return null;
    const email = emailFromIdToken(json.id_token);
    if (!email) return null;
    return { refreshToken: json.refresh_token, accessToken: json.access_token, email };
  } catch {
    return null;
  }
}

/**
 * Revoke a Google token so a disconnected mailbox leaves no live grant. Never throws: a failed
 * revoke must not block the disconnect or delete that calls it. The token goes in the body only.
 */
export async function revokeGoogleToken(token: string): Promise<boolean> {
  try {
    const res = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 200) return true;
    console.warn(`[inbox] Google token revoke refused: HTTP ${res.status}`);
    return false;
  } catch (err) {
    console.warn(`[inbox] Google token revoke failed: ${err instanceof Error ? err.name : "unknown"}`);
    return false;
  }
}
