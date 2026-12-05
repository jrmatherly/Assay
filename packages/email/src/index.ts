import { Resend } from "resend";
import { resolveEmailProvider } from "./provider";
import { createSmtpClient, readSmtpConfig, type EmailClient } from "./smtp";

let _resend: EmailClient | null = null;

/**
 * The client every send in `send.ts` uses. Despite the name it is the ACTIVE provider's client:
 * Resend, or the SMTP adapter (`./smtp`), which answers in the same `{ data, error }` shape. The
 * name is kept so `send.ts` matches upstream line for line (see docs/upstream-review/deviations.md).
 * Lazy, so importing this module never throws during a build.
 */
export function getResend(): EmailClient {
  if (!_resend) {
    const provider = resolveEmailProvider();
    if (!provider) {
      throw new Error(
        "No email provider is configured (set RESEND_API_KEY, or SMTP_HOST). " +
          "Email sending is unavailable."
      );
    }
    _resend = provider === "smtp" ? createSmtpClient(readSmtpConfig()) : new Resend(process.env.RESEND_API_KEY!.trim());
  }
  return _resend;
}

export { resolveEmailProvider, type EmailProviderId } from "./provider";

export const EMAIL_FROM = process.env.EMAIL_FROM ?? "assay@example.com";

/** Get the base app URL for links in emails */
export function getAppUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL ?? "https://assay.matherly.net";
}

export { sendJobAlertEmail, sendFollowUpNudgeEmail, sendWelcomeEmail, sendSubscriptionConfirmedEmail, sendVerificationEmail, sendPasswordResetEmail, sendOrganizationInvitationEmail, isDeduplicatedEmail, type DeduplicatedEmail } from "./send";
export { JobAlertEmail } from "./templates/job-alert";
export { FollowUpNudgeEmail } from "./templates/follow-up-nudge";
export { WelcomeEmail } from "./templates/welcome";
export { SubscriptionConfirmedEmail } from "./templates/subscription-confirmed";
export { VerificationEmail } from "./templates/verification-email";
export { PasswordResetEmail } from "./templates/password-reset";
export { OrganizationInvitationEmail } from "./templates/organization-invitation";
