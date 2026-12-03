// Imports nothing: the startup check loads this at boot.

export type EmailProviderId = "resend" | "smtp";

// A copied .env.example leaves unused variables blank, so blank counts as unset.
const isSet = (value: string | undefined) => !!value?.trim();

export function resolveEmailProvider(env: NodeJS.ProcessEnv = process.env): EmailProviderId | null {
  const hasResend = isSet(env.RESEND_API_KEY);
  const hasSmtp = isSet(env.SMTP_HOST);
  switch (env.EMAIL_PROVIDER?.trim().toLowerCase() || "") {
    case "resend":
      return hasResend ? "resend" : null;
    case "smtp":
      return hasSmtp ? "smtp" : null;
    case "":
      return hasResend ? "resend" : hasSmtp ? "smtp" : null;
    default:
      return null;
  }
}
