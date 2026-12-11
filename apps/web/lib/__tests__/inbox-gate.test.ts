import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isNonCompanyDomain, passesJobGate, senderDomain, urlDomain } from "../inbox-gate";

const env = (fromAddr: string | null, subject: string | null = null, replyTo: string | null = null) => ({
  fromAddr,
  replyTo,
  subject,
});
const company = (name: string | null, domain: string | null) => ({ name, domain });

describe("passesJobGate", () => {
  it("passes applicant-tracking mail, subdomains included", () => {
    expect(passesJobGate(env("Acme Recruiting <no-reply@us.greenhouse-mail.io>"), [])).toBe(true);
  });

  it("passes a job board's application sender but not its alerts", () => {
    expect(passesJobGate(env("jobs-noreply@linkedin.com"), [])).toBe(true);
    expect(passesJobGate(env("jobalerts-noreply@linkedin.com"), [])).toBe(false);
  });

  it("passes a company's domain or subdomain, never a bare suffix", () => {
    expect(passesJobGate(env("x@mail.acme.com"), [company(null, "acme.com")])).toBe(true);
    expect(passesJobGate(env("x@dropbox.com"), [company(null, "box.com")])).toBe(false);
  });

  it("ignores a company domain that is a job board or free mail", () => {
    const linkedInJob = company("Acme Corp", urlDomain("https://www.linkedin.com/company/acme"));
    expect(linkedInJob.domain).toBe("linkedin.com");
    expect(passesJobGate(env("jobalerts-noreply@linkedin.com", "New jobs for you"), [linkedInJob])).toBe(false);
    expect(passesJobGate(env("friend@gmail.com"), [company(null, "gmail.com")])).toBe(false);
  });

  it("passes a company name named as a whole word", () => {
    expect(passesJobGate(env("x@example.org", "Your application to Northwind"), [company("Northwind", null)])).toBe(true);
    expect(passesJobGate(env("x@example.org", "Your metadata report"), [company("Meta", null)])).toBe(false);
    expect(passesJobGate(env("X <x@x.com>", "X"), [company("X", null)])).toBe(false);
  });

  it("checks reply-to against the company domain", () => {
    expect(passesJobGate(env("someone@gmail.com", "Hello", "talent@acme.com"), [company(null, "acme.com")])).toBe(true);
  });

  it("does not pass unrelated mail or empty headers", () => {
    expect(passesJobGate(env("news@substack.com", "5 interview tips"), [company("Northwind", "northwind.io")])).toBe(false);
    expect(passesJobGate(env(null, null, null), [company("Northwind", "northwind.io")])).toBe(false);
  });
});

// The privacy bullet (apps/docs/src/content/docs/privacy.mdx) and the connect screen
// (apps/web/components/inbox/inbox-connect.tsx) list exactly these four reasons to download a
// message. A gate change that fails here changes that copy too.
describe("privacy bullet: the four reasons a message is downloaded", () => {
  const acme = [company("Acme", "acme.com")];
  it("1. its sender or reply-to address is a hiring, scheduling or document-signing service", () => {
    expect(passesJobGate(env("no-reply@greenhouse-mail.io"), [])).toBe(true);
    expect(passesJobGate(env("x@example.org", null, "no-reply@calendly.com"), [])).toBe(true);
    expect(passesJobGate(env("dse@docusign.net"), [])).toBe(true);
  });
  it("2. its sender or reply-to address is a company you applied to or saved", () => {
    expect(passesJobGate(env("x@example.org", null, "talent@acme.com"), acme)).toBe(true);
  });
  it("3. its sender or subject names one of those companies", () => {
    expect(passesJobGate(env("Acme Talent <x@example.org>"), acme)).toBe(true);
    expect(passesJobGate(env("x@example.org", "Update from Acme"), acme)).toBe(true);
  });
  it("4. it is a LinkedIn or Indeed application or InMail notice", () => {
    expect(passesJobGate(env("inmail-hit-reply@linkedin.com"), [])).toBe(true);
    expect(passesJobGate(env("indeedapply@indeed.com"), [])).toBe(true);
  });
  it("nothing else", () => {
    expect(passesJobGate(env("x@example.org", "Weekend sale", "y@example.net"), acme)).toBe(false);
  });
});

describe("isNonCompanyDomain", () => {
  it("matches a listed domain and its subdomains only", () => {
    expect(isNonCompanyDomain("linkedin.com")).toBe(true);
    expect(isNonCompanyDomain("mail.linkedin.com")).toBe(true);
    expect(isNonCompanyDomain("notlinkedin.com")).toBe(false);
  });
});

describe("senderDomain", () => {
  it("reads the domain of a bare or bracketed address", () => {
    expect(senderDomain("x@Box.com")).toBe("box.com");
    expect(senderDomain("Box Talent <talent@mail.box.com>")).toBe("mail.box.com");
  });

  it("ignores an @ in the display name", () => {
    expect(senderDomain('"jobs@box.com" <noreply@other.example>')).toBe("other.example");
    expect(senderDomain('"<jobs@box.com>" <noreply@other.example>')).toBe("other.example");
  });

  it("returns null without a usable address", () => {
    expect(senderDomain(null)).toBeNull();
    expect(senderDomain("Box Talent")).toBeNull();
    expect(senderDomain("x@")).toBeNull();
  });
});

/**
 * Opt-in check against the prototype's labelled datasets (no network):
 *
 *   INBOX_EVAL_DIR=<dir with corpus.json and heldout.json> pnpm test --selectProjects web-lib --testPathPatterns inbox-gate
 */
// eslint-disable-next-line turbo/no-undeclared-env-vars -- an opt-in local check, not a build input
const dir = process.env.INBOX_EVAL_DIR;
(dir ? describe : describe.skip)("passesJobGate on the prototype datasets", () => {
  interface EvalEmail {
    kind: string;
    label: string;
    from: string | null;
    subject: string | null;
  }
  type Company = { name: string | null; domain: string | null };
  const count = (file: string) => {
    const set: { appliedCompanies?: Company[]; emails: EvalEmail[] } = JSON.parse(readFileSync(resolve(dir!, file), "utf8"));
    const { emails } = set;
    // Without a list, P3's stand-in is built from the set's own labels: it guards against regressions, not generalisation.
    const companies =
      set.appliedCompanies ??
      [...new Set(emails.filter((e) => e.kind === "pipeline" && e.label !== "recruiter").map((e) => senderDomain(e.from)))]
        .filter((d): d is string => !!d && !isNonCompanyDomain(d))
        .map((domain) => ({ name: null, domain }));
    const passes = (e: EvalEmail) => passesJobGate(env(e.from, e.subject), companies);
    const job = emails.filter((e) => e.kind === "pipeline");
    const non = emails.filter((e) => e.kind !== "pipeline");
    return { job: job.filter(passes).length, jobTotal: job.length, leak: non.filter(passes).length, nonTotal: non.length };
  };

  it.each([
    ["corpus.json", { jobTotal: 58, nonTotal: 41, minJob: 52, maxLeak: 3 }],
    ["heldout.json", { jobTotal: 28, nonTotal: 17, minJob: 23, maxLeak: 1 }],
  ])("keeps the bar on %s", (file, bar) => {
    const c = count(file);
    console.log("inbox-gate", file, c);
    expect(c.jobTotal).toBe(bar.jobTotal);
    expect(c.nonTotal).toBe(bar.nonTotal);
    expect(c.job).toBeGreaterThanOrEqual(bar.minJob);
    expect(c.leak).toBeLessThanOrEqual(bar.maxLeak);
  });
});
