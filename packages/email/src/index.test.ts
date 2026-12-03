jest.mock("resend", () => ({ Resend: jest.fn(() => ({ emails: { send: jest.fn() } })) }));
jest.mock("./smtp", () => ({
  ...jest.requireActual("./smtp"),
  createSmtpClient: jest.fn(() => ({ marker: "smtp" })),
}));

const ORIGINAL_ENV = process.env;

function loadIndex() {
  jest.resetModules();
  return {
    index: require("./index") as typeof import("./index"),
    Resend: (require("resend") as typeof import("resend")).Resend as unknown as jest.Mock,
    createSmtpClient: (require("./smtp") as typeof import("./smtp")).createSmtpClient as jest.Mock,
  };
}

beforeEach(() => {
  process.env = { ...ORIGINAL_ENV };
  for (const name of Object.keys(process.env)) {
    if (name === "EMAIL_PROVIDER" || name === "RESEND_API_KEY" || name.startsWith("SMTP_")) delete process.env[name];
  }
});

afterEach(() => {
  process.env = ORIGINAL_ENV;
});

describe("getResend", () => {
  it("returns the Resend client when RESEND_API_KEY is set", () => {
    process.env.RESEND_API_KEY = "re_test";
    const { index, Resend } = loadIndex();
    const client = index.getResend();
    expect(Resend).toHaveBeenCalledWith("re_test");
    expect(client).toBe(Resend.mock.results[0]!.value);
  });

  it("returns the SMTP client when only SMTP_HOST is set", () => {
    process.env.SMTP_HOST = "mail.internal";
    const { index, createSmtpClient } = loadIndex();
    expect(index.getResend()).toEqual({ marker: "smtp" });
    expect(createSmtpClient).toHaveBeenCalledWith({ host: "mail.internal", port: 587, secure: false });
  });

  it("returns the SMTP client when EMAIL_PROVIDER=smtp and both are configured", () => {
    process.env.EMAIL_PROVIDER = "smtp";
    process.env.RESEND_API_KEY = "re_test";
    process.env.SMTP_HOST = "mail.internal";
    const { index, Resend } = loadIndex();
    expect(index.getResend()).toEqual({ marker: "smtp" });
    expect(Resend).not.toHaveBeenCalled();
  });

  it("throws when no provider is configured", () => {
    const { index } = loadIndex();
    expect(() => index.getResend()).toThrow(
      new Error("No email provider is configured (set RESEND_API_KEY, or SMTP_HOST). Email sending is unavailable."),
    );
  });

  it("builds the client once and returns the same object", () => {
    process.env.SMTP_HOST = "mail.internal";
    const { index, createSmtpClient } = loadIndex();
    expect(index.getResend()).toBe(index.getResend());
    expect(createSmtpClient).toHaveBeenCalledTimes(1);
  });
});
