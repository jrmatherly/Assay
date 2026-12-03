import { resolveEmailProvider } from "./provider";

const cases: [Record<string, string | undefined>, "resend" | "smtp" | null][] = [
  [{}, null],
  [{ RESEND_API_KEY: "re_x" }, "resend"],
  [{ SMTP_HOST: "mail.internal" }, "smtp"],
  [{ RESEND_API_KEY: "re_x", SMTP_HOST: "mail.internal" }, "resend"],
  [{ EMAIL_PROVIDER: "smtp", RESEND_API_KEY: "re_x", SMTP_HOST: "mail.internal" }, "smtp"],
  [{ EMAIL_PROVIDER: " SMTP ", SMTP_HOST: "mail.internal" }, "smtp"],
  [{ EMAIL_PROVIDER: "smtp", RESEND_API_KEY: "re_x" }, null],
  [{ EMAIL_PROVIDER: "resend", SMTP_HOST: "mail.internal" }, null],
  [{ EMAIL_PROVIDER: "", SMTP_HOST: "mail.internal" }, "smtp"],
  [{ EMAIL_PROVIDER: "sendgrid", RESEND_API_KEY: "re_x" }, null],
  // A copied .env.example leaves unused variables blank: blank counts as unset.
  [{ RESEND_API_KEY: "", SMTP_HOST: "mail.internal" }, "smtp"],
  [{ RESEND_API_KEY: "  ", SMTP_HOST: "mail.internal" }, "smtp"],
  [{ RESEND_API_KEY: "re_x", SMTP_HOST: " " }, "resend"],
  [{ EMAIL_PROVIDER: "smtp", SMTP_HOST: "" }, null],
];

describe("resolveEmailProvider", () => {
  it.each(cases)("%j resolves to %p", (env, expected) => {
    expect(resolveEmailProvider(env)).toBe(expected);
  });
});
