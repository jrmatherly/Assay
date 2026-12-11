import type { InboxCategory } from "@ever-hust/ai";

// Types only: the client component inbox-view.tsx imports this module.

export const CATEGORY_LABELS: Record<InboxCategory, string> = {
  offer: "Offer",
  rejection: "Rejection",
  interview: "Interview",
  scheduling: "Scheduling",
  recruiter: "Recruiter",
  application: "Application",
  other: "Other",
};

export const ATS_DOMAINS = ["greenhouse.io", "greenhouse-mail.io", "lever.co", "myworkday.com", "workday.com", "ashbyhq.com", "icims.com",
  "smartrecruiters.com", "workablemail.com", "workable.com", "jobvite.com", "taleo.net", "successfactors.com", "bamboohr.com",
  "breezy.hr", "recruitee.com", "jazzhr.com", "applytojob.com", "teamtailor.com", "personio.de", "rippling.com", "dover.com",
  "gem.com", "goodtime.io", "calendly.com", "hackerrank.com", "codesignal.com", "coderpad.io", "karat.com", "checkr.com",
  "hirevue.com", "docusign.net"];
// Job boards: only their application and InMail senders, never the alert senders.
export const BOARD_SENDERS = [/^jobs-noreply@linkedin\.com$/, /^inmail-hit-reply@linkedin\.com$/, /^indeedapply@indeed\.com$/];
// Never a company's own domain: job boards and free mail. A LinkedIn job's companyUrl is
// https://www.linkedin.com/company/<slug> (Trommel normalizes it), so its domain is linkedin.com.
export const NON_COMPANY_DOMAINS = ["linkedin.com", "indeed.com", "glassdoor.com", "ziprecruiter.com", "gmail.com",
  "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "me.com", "mac.com", "aol.com",
  "proton.me", "protonmail.com"];

/** Exact host or a true subdomain ("mail.box.com"); never a bare suffix ("dropbox.com" is not "box.com"). */
export function inDomain(domain: string, parent: string): boolean {
  return domain === parent || domain.endsWith("." + parent);
}

export function isNonCompanyDomain(domain: string): boolean {
  return NON_COMPANY_DOMAINS.some((d) => inDomain(domain, d));
}

/**
 * Whether a company name appears as a whole word in `hay` (lower case). Lookarounds rather than \b
 * so names ending in a symbol ("c++") still match. Names under 4 characters never match.
 */
export function namesCompany(hay: string, name: string | null): boolean {
  const n = (name ?? "").trim().toLowerCase();
  if (n.length < 4) return false;
  const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`).test(hay);
}

/**
 * Decide from headers alone whether a message is worth downloading and classifying: an
 * applicant-tracking sender, a job board's application sender, or one of the user's companies by
 * domain or by name.
 */
export function passesJobGate(
  env: { fromAddr: string | null; replyTo: string | null; subject: string | null },
  companies: Array<{ name: string | null; domain: string | null }>,
): boolean {
  const domains = [senderDomain(env.fromAddr), senderDomain(env.replyTo)].filter((d): d is string => !!d);
  if (domains.some((d) => ATS_DOMAINS.some((a) => inDomain(d, a)))) return true;
  if (env.fromAddr && BOARD_SENDERS.some((r) => r.test(bareAddress(env.fromAddr!)))) return true;
  const hay = `${env.fromAddr ?? ""} ${env.subject ?? ""}`.toLowerCase();
  return companies.some(
    (c) =>
      (c.domain && !isNonCompanyDomain(c.domain) && domains.some((d) => inDomain(d, c.domain!))) ||
      namesCompany(hay, c.name),
  );
}

/** The address inside the last angle brackets, or the whole string, in lower case. */
function bareAddress(fromAddr: string): string {
  const angles = fromAddr.match(/<([^<>]*)>/g);
  return (angles ? angles[angles.length - 1]!.slice(1, -1) : fromAddr).trim().toLowerCase();
}

/**
 * Extract a bare domain from a "Name <user@host>" address string. The domain
 * comes from the address in the angle brackets, never from the display name,
 * which is free text and can hold an "@" too ("jobs@box.com" <x@ats.example>).
 */
export function senderDomain(fromAddr?: string | null): string | null {
  if (!fromAddr) return null;
  const angles = fromAddr.match(/<[^<>]*>/g);
  const addr = angles ? angles[angles.length - 1]! : fromAddr;
  const at = addr.lastIndexOf("@");
  if (at < 0) return null;
  const m = addr.slice(at + 1).match(/^[a-z0-9.-]+/i);
  return m ? m[0].toLowerCase().replace(/\.+$/, "") || null : null;
}

/** Extract a bare host (sans www.) from a company URL like "https://acme.com/jobs". */
export function urlDomain(url?: string | null): string | null {
  if (!url) return null;
  try {
    const u = url.includes("://") ? url : `https://${url}`;
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}
