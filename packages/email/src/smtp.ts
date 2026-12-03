import nodemailer from "nodemailer";
import type { Resend } from "resend";

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  auth?: { user: string; pass: string };
  idempotencyHeader?: string;
}

// nodemailer's defaults are 2 min, 30 s and 10 min; the cron routes stop work at 240 s.
export const SMTP_TIMEOUTS_MS = { connection: 10_000, greeting: 10_000, socket: 30_000 } as const;

// A copied .env.example leaves unused variables blank, so blank counts as unset.
const read = (env: NodeJS.ProcessEnv, name: string) => env[name]?.trim() || undefined;

export function readSmtpConfig(env: NodeJS.ProcessEnv = process.env): SmtpConfig {
  const host = read(env, "SMTP_HOST");
  if (!host) throw new Error("SMTP_HOST is not set.");

  const portText = read(env, "SMTP_PORT");
  const port = portText === undefined ? 587 : Number(portText);
  if (!/^\d+$/.test(portText ?? "587") || port < 1 || port > 65535) {
    throw new Error(`SMTP_PORT must be a port number from 1 to 65535, got "${portText}".`);
  }

  const secureText = read(env, "SMTP_SECURE")?.toLowerCase();
  if (secureText !== undefined && secureText !== "true" && secureText !== "false") {
    throw new Error(`SMTP_SECURE must be "true" or "false", got "${secureText}".`);
  }
  const secure = secureText === undefined ? port === 465 : secureText === "true";

  const config: SmtpConfig = { host, port, secure };
  const user = read(env, "SMTP_USER");
  if (user) config.auth = { user, pass: read(env, "SMTP_PASSWORD") ?? "" };

  const header = read(env, "SMTP_IDEMPOTENCY_HEADER");
  if (header !== undefined) {
    if (!/^[A-Za-z0-9-]+$/.test(header)) {
      throw new Error("SMTP_IDEMPOTENCY_HEADER may contain only letters, digits and hyphens.");
    }
    config.idempotencyHeader = header;
  }
  return config;
}

export interface SmtpSendError {
  name:
    | "invalid_idempotent_request"
    | "concurrent_idempotent_requests"
    | "smtp_deferred"
    | "smtp_rejected"
    | "smtp_unreachable"
    | "smtp_unknown"
    | "smtp_unsupported_field";
  statusCode: 409 | 422 | 503;
  message: string;
}

const UNREACHABLE_ORIGINAL_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH", "EAI_AGAIN"]);
const CONNECT_PHASE_TIMEOUTS = new Set(["CONNECT_TIMEOUT", "GREETING_TIMEOUT", "UPGRADE_TIMEOUT"]);

/**
 * Map a nodemailer failure to the error shape `send.ts` reads from Resend. Retried (503) only when
 * the server certainly did not accept the message; the two idempotency answers need the documented
 * wording, because `replayed` makes a run record the email as sent.
 */
export function classifySmtpError(err: unknown, keyHeaderSent: boolean): SmtpSendError {
  const e = (typeof err === "object" && err !== null ? err : {}) as {
    message?: string; code?: string; originalCode?: string; timeoutType?: string;
    responseCode?: number; response?: string; permanent?: boolean;
  };
  const message = e.message ?? e.response ?? String(err);

  if (typeof e.responseCode === "number") {
    const text = e.response ?? "";
    if (keyHeaderSent && /idempoten/i.test(text)) {
      if (e.permanent && /already been used/i.test(text)) return { name: "invalid_idempotent_request", statusCode: 409, message };
      if (!e.permanent && /being processed/i.test(text)) return { name: "concurrent_idempotent_requests", statusCode: 409, message };
    }
    return e.permanent
      ? { name: "smtp_rejected", statusCode: 422, message }
      : { name: "smtp_deferred", statusCode: 503, message };
  }

  const neverConnected =
    e.code === "EDNS" ||
    (e.originalCode !== undefined && UNREACHABLE_ORIGINAL_CODES.has(e.originalCode)) ||
    (e.code === "ETIMEDOUT" && e.timeoutType !== undefined && CONNECT_PHASE_TIMEOUTS.has(e.timeoutType));
  return neverConnected
    ? { name: "smtp_unreachable", statusCode: 503, message }
    : { name: "smtp_unknown", statusCode: 422, message };
}

/** The part of the Resend client `send.ts` uses. */
export type EmailClient = { emails: { send: Resend["emails"]["send"] } };

const SUPPORTED_FIELDS = new Set(["from", "to", "subject", "html"]);
const HEADER_SAFE_KEY = /^[\x21-\x7e]{1,255}$/;

export function createSmtpClient(
  config: SmtpConfig,
  createTransport?: typeof import("nodemailer").createTransport,
): EmailClient {
  let transport: ReturnType<typeof nodemailer.createTransport> | undefined;

  async function send(payload: Record<string, unknown>, options?: { idempotencyKey?: string }) {
    const unsupported = Object.keys(payload).filter((key) => !SUPPORTED_FIELDS.has(key));
    if (unsupported.length > 0) {
      const error: SmtpSendError = {
        name: "smtp_unsupported_field",
        statusCode: 422,
        message: `The SMTP provider cannot send these fields: ${unsupported.join(", ")}.`,
      };
      return { data: null, error };
    }

    const key = options?.idempotencyKey;
    const headerName = config.idempotencyHeader;
    const keyHeaderSent = !!headerName && key !== undefined && HEADER_SAFE_KEY.test(key);
    const message = keyHeaderSent ? { ...payload, headers: { [headerName]: key } } : payload;

    try {
      // Resolved lazily: under Jest the default import is undefined unless the module is mocked.
      transport ??= (createTransport ?? nodemailer.createTransport)({
        host: config.host,
        port: config.port,
        secure: config.secure,
        ...(config.auth && { auth: config.auth }),
        connectionTimeout: SMTP_TIMEOUTS_MS.connection,
        greetingTimeout: SMTP_TIMEOUTS_MS.greeting,
        socketTimeout: SMTP_TIMEOUTS_MS.socket,
      });
      const info = await transport.sendMail(message);
      return { data: { id: info.messageId }, error: null };
    } catch (err) {
      return { data: null, error: classifySmtpError(err, keyHeaderSent) };
    }
  }

  // Only data.id and error.name, statusCode and message carry meaning for send.ts.
  return { emails: { send: send as unknown as Resend["emails"]["send"] } };
}
