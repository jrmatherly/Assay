/* eslint-disable turbo/no-undeclared-env-vars */
/**
 * Tests for apps/web/lib/startup-checks.ts
 *
 * Tests the runStartupChecks() function by manipulating process.env
 * to simulate different environment configurations.
 */

import { runStartupChecks } from "../startup-checks";

describe("runStartupChecks", () => {
  const originalEnv = process.env;

  // Suppress console output during tests
  let logSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  function warnings(): string[] {
    return warnSpy.mock.calls
      .map((args: unknown[]) => args[0])
      .filter((first: unknown): first is string => typeof first === "string");
  }

  beforeEach(() => {
    process.env = { ...originalEnv };
    logSpy = jest.spyOn(console, "log").mockImplementation();
    warnSpy = jest.spyOn(console, "warn").mockImplementation();
    errorSpy = jest.spyOn(console, "error").mockImplementation();
  });

  afterEach(() => {
    process.env = originalEnv;
    logSpy.mockRestore();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });

  function setMinimalCriticalVars() {
    process.env.DATABASE_URL = "postgres://localhost:5432/test";
    process.env.BETTER_AUTH_SECRET = "test-secret-value";
  }

  describe("critical environment variables", () => {
    it("throws when DATABASE_URL is missing", () => {
      process.env.BETTER_AUTH_SECRET = "test-secret";
      delete process.env.DATABASE_URL;

      expect(() => runStartupChecks()).toThrow("DATABASE_URL");
    });

    it("throws when BETTER_AUTH_SECRET is missing", () => {
      process.env.DATABASE_URL = "postgres://localhost:5432/test";
      delete process.env.BETTER_AUTH_SECRET;

      expect(() => runStartupChecks()).toThrow("BETTER_AUTH_SECRET");
    });

    it("throws when both critical vars are missing", () => {
      delete process.env.DATABASE_URL;
      delete process.env.BETTER_AUTH_SECRET;

      expect(() => runStartupChecks()).toThrow();
    });

    it("throws with FATAL prefix in the error message", () => {
      delete process.env.DATABASE_URL;
      delete process.env.BETTER_AUTH_SECRET;

      expect(() => runStartupChecks()).toThrow(/FATAL/);
    });

    it("logs error message before throwing", () => {
      delete process.env.DATABASE_URL;
      delete process.env.BETTER_AUTH_SECRET;

      expect(() => runStartupChecks()).toThrow();
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining("FATAL"),
      );
    });

    it("does not throw when all critical vars are set", () => {
      setMinimalCriticalVars();

      expect(() => runStartupChecks()).not.toThrow();
    });

    it("does not throw when critical vars are set even if optional ones are missing", () => {
      setMinimalCriticalVars();
      // Explicitly remove optional vars
      delete process.env.OPENROUTER_API_KEY;
      delete process.env.ANTHROPIC_API_KEY;
      delete process.env.LANGFUSE_PUBLIC_KEY;
      delete process.env.TRIGGER_SECRET_KEY;

      expect(() => runStartupChecks()).not.toThrow();
    });

    it("treats empty string as missing", () => {
      process.env.DATABASE_URL = "";
      process.env.BETTER_AUTH_SECRET = "test-secret";

      expect(() => runStartupChecks()).toThrow("DATABASE_URL");
    });
  });

  describe("AI provider cross-check", () => {
    it("warns when neither OPENROUTER_API_KEY nor ANTHROPIC_API_KEY is set", () => {
      setMinimalCriticalVars();
      delete process.env.OPENROUTER_API_KEY;
      delete process.env.ANTHROPIC_API_KEY;

      runStartupChecks();

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("OPENROUTER_API_KEY"),
      );
    });

    it("does not warn about AI provider when OPENROUTER_API_KEY is set", () => {
      setMinimalCriticalVars();
      process.env.OPENROUTER_API_KEY = "or-test-key";
      delete process.env.ANTHROPIC_API_KEY;

      runStartupChecks();

      const aiWarningCalls = warnSpy.mock.calls.filter(
        (args: unknown[]) =>
          typeof args[0] === "string" &&
          args[0].includes("OPENROUTER_API_KEY") &&
          args[0].includes("ANTHROPIC_API_KEY"),
      );
      expect(aiWarningCalls).toHaveLength(0);
    });

    it("does not warn about AI provider when ANTHROPIC_API_KEY is set", () => {
      setMinimalCriticalVars();
      delete process.env.OPENROUTER_API_KEY;
      process.env.ANTHROPIC_API_KEY = "sk-ant-test-key";

      runStartupChecks();

      const aiWarningCalls = warnSpy.mock.calls.filter(
        (args: unknown[]) =>
          typeof args[0] === "string" &&
          args[0].includes("OPENROUTER_API_KEY") &&
          args[0].includes("ANTHROPIC_API_KEY"),
      );
      expect(aiWarningCalls).toHaveLength(0);
    });

    it("does not warn when both AI provider keys are set", () => {
      setMinimalCriticalVars();
      process.env.OPENROUTER_API_KEY = "or-test-key";
      process.env.ANTHROPIC_API_KEY = "sk-ant-test-key";

      runStartupChecks();

      const aiWarningCalls = warnSpy.mock.calls.filter(
        (args: unknown[]) =>
          typeof args[0] === "string" &&
          args[0].includes("OPENROUTER_API_KEY") &&
          args[0].includes("ANTHROPIC_API_KEY"),
      );
      expect(aiWarningCalls).toHaveLength(0);
    });
  });

  describe("email provider cross-check", () => {
    const NO_EMAIL_PROVIDER =
      "No email provider is configured (set RESEND_API_KEY, or SMTP_HOST). Transactional emails will not be sent.";

    function clearEmailVars() {
      for (const name of Object.keys(process.env)) {
        if (name === "EMAIL_PROVIDER" || name === "RESEND_API_KEY" || name.startsWith("SMTP_")) {
          delete process.env[name];
        }
      }
    }

    it("warns when neither RESEND_API_KEY nor SMTP_HOST is set", () => {
      clearEmailVars();
      setMinimalCriticalVars();

      runStartupChecks();

      expect(warnings().some((w) => w.includes(NO_EMAIL_PROVIDER))).toBe(true);
    });

    it("does not warn about email when only SMTP_HOST is set", () => {
      clearEmailVars();
      setMinimalCriticalVars();
      process.env.SMTP_HOST = "mail.internal";

      runStartupChecks();

      expect(warnings().filter((w) => w.includes("email provider"))).toHaveLength(0);
      expect(warnings().filter((w) => w.includes("RESEND_API_KEY"))).toHaveLength(0);
    });

    it("warns when EMAIL_PROVIDER=smtp but only RESEND_API_KEY is set", () => {
      clearEmailVars();
      setMinimalCriticalVars();
      process.env.EMAIL_PROVIDER = "smtp";
      process.env.RESEND_API_KEY = "re_test_123";

      runStartupChecks();

      expect(warnings().some((w) => w.includes(NO_EMAIL_PROVIDER))).toBe(true);
    });
  });

  describe("jobs API cross-check", () => {
    const NO_JOBS_API = "EVER_JOBS_API_URL is not set. Job sync will not run.";

    it.each([["not set", undefined], ["blank", "   "]])("warns when EVER_JOBS_API_URL is %s", (_label, value) => {
      setMinimalCriticalVars();
      if (value === undefined) delete process.env.EVER_JOBS_API_URL;
      else process.env.EVER_JOBS_API_URL = value;

      runStartupChecks();

      expect(warnings().some((w) => w.includes(NO_JOBS_API))).toBe(true);
    });

    it("does not warn about EVER_JOBS_API_URL when it is set", () => {
      setMinimalCriticalVars();
      process.env.EVER_JOBS_API_URL = "http://jobs-api:3001";

      runStartupChecks();

      expect(warnings().filter((w) => w.includes("EVER_JOBS_API_URL"))).toHaveLength(0);
    });
  });

  describe("client address cross-check", () => {
    const FORGEABLE = "Neither CLIENT_IP_HEADER nor CLIENT_IP_TRUSTED_PROXIES is set";
    const BOTH = "CLIENT_IP_HEADER and CLIENT_IP_TRUSTED_PROXIES are both set";

    function setNodeEnv(value: string) {
      (process.env as Record<string, string>).NODE_ENV = value;
    }

    beforeEach(() => {
      delete process.env.CLIENT_IP_TRUSTED_PROXIES;
    });

    it("warns in production when neither CLIENT_IP_HEADER nor CLIENT_IP_TRUSTED_PROXIES is set", () => {
      setMinimalCriticalVars();
      setNodeEnv("production");
      delete process.env.CLIENT_IP_HEADER;

      runStartupChecks();

      expect(warnings().some((w) => w.includes(FORGEABLE))).toBe(true);
    });

    it("does not warn in production when only CLIENT_IP_TRUSTED_PROXIES is set", () => {
      setMinimalCriticalVars();
      setNodeEnv("production");
      delete process.env.CLIENT_IP_HEADER;
      process.env.CLIENT_IP_TRUSTED_PROXIES = "10.42.0.0/16";

      runStartupChecks();

      expect(warnings().filter((w) => w.includes("CLIENT_IP_"))).toHaveLength(0);
    });

    it("warns in production when both are set: the header is read first", () => {
      setMinimalCriticalVars();
      setNodeEnv("production");
      process.env.CLIENT_IP_HEADER = "cf-connecting-ip";
      process.env.CLIENT_IP_TRUSTED_PROXIES = "10.42.0.0/16";

      runStartupChecks();

      expect(warnings().some((w) => w.includes(BOTH))).toBe(true);
    });

    it.each(["10.42.0.0/33", "10.42.0.0/16, proxy.internal", "10.42.0.0/x"])(
      "refuses to start when CLIENT_IP_TRUSTED_PROXIES holds an entry that is not an address or range (%s)",
      (value) => {
        setMinimalCriticalVars();
        process.env.CLIENT_IP_TRUSTED_PROXIES = value;

        expect(() => runStartupChecks()).toThrow(/CLIENT_IP_TRUSTED_PROXIES/);
      },
    );

    it("starts with IPv4 and IPv6 ranges and single addresses", () => {
      setMinimalCriticalVars();
      process.env.CLIENT_IP_TRUSTED_PROXIES = "10.42.0.0/16, 2001:db8::/32, 192.0.2.1";

      expect(() => runStartupChecks()).not.toThrow();
    });

    it("does not warn in production when CLIENT_IP_HEADER is set", () => {
      setMinimalCriticalVars();
      setNodeEnv("production");
      process.env.CLIENT_IP_HEADER = "cf-connecting-ip";

      runStartupChecks();

      expect(warnings().filter((w) => w.includes("CLIENT_IP_HEADER"))).toHaveLength(0);
    });

    it("refuses to start when CLIENT_IP_HEADER is not a valid header name", () => {
      setMinimalCriticalVars();
      process.env.CLIENT_IP_HEADER = "cf connecting ip";

      expect(() => runStartupChecks()).toThrow(/CLIENT_IP_HEADER/);
    });

    it("does not warn outside production", () => {
      setMinimalCriticalVars();
      setNodeEnv("development");
      delete process.env.CLIENT_IP_HEADER;

      runStartupChecks();

      expect(warnings().filter((w) => w.includes("CLIENT_IP_HEADER"))).toHaveLength(0);
    });
  });

  describe("Pocket ID issuer cross-check", () => {
    const INSECURE = "POCKET_ID_ISSUER is not an https URL";

    it("warns in production when the issuer is not https", () => {
      setMinimalCriticalVars();
      (process.env as Record<string, string>).NODE_ENV = "production";
      process.env.POCKET_ID_ISSUER = "http://id.example.com";

      runStartupChecks();

      expect(warnings().some((w) => w.includes(INSECURE))).toBe(true);
    });

    it.each(["https://id.example.com", undefined])("does not warn in production for %s", (issuer) => {
      setMinimalCriticalVars();
      (process.env as Record<string, string>).NODE_ENV = "production";
      if (issuer) process.env.POCKET_ID_ISSUER = issuer;
      else delete process.env.POCKET_ID_ISSUER;

      runStartupChecks();

      expect(warnings().filter((w) => w.includes("POCKET_ID_ISSUER"))).toHaveLength(0);
    });
  });

  describe("Pocket ID role groups cross-check", () => {
    const ROLE_KEYS = ["POCKET_ID_ADMIN_GROUPS", "POCKET_ID_RECRUITER_GROUPS", "POCKET_ID_SESSION_MAX_HOURS"];
    const roleWarnings = () => warnings().filter((w) => ROLE_KEYS.some((k) => w.includes(k)));
    const pocketId = () => {
      process.env.POCKET_ID_ISSUER = "https://id.example.com";
      process.env.POCKET_ID_CLIENT_ID = "client";
      process.env.POCKET_ID_CLIENT_SECRET = "secret";
    };
    beforeEach(() => {
      setMinimalCriticalVars();
      for (const name of ROLE_KEYS) delete process.env[name];
    });

    it("warns when role groups are set without Pocket ID configured", () => {
      delete process.env.POCKET_ID_ISSUER;
      process.env.POCKET_ID_ADMIN_GROUPS = "assay_admins";

      runStartupChecks();

      expect(roleWarnings().some((w) => w.includes("Pocket ID is not configured"))).toBe(true);
    });

    it("warns when role groups are set but no admin group is", () => {
      pocketId();
      process.env.POCKET_ID_RECRUITER_GROUPS = "assay_recruiters";

      runStartupChecks();

      expect(roleWarnings().some((w) => w.includes("POCKET_ID_ADMIN_GROUPS is empty"))).toBe(true);
    });

    it.each(["0", "abc", "-2", "Infinity", "169"])("warns when POCKET_ID_SESSION_MAX_HOURS is %s", (value) => {
      pocketId();
      process.env.POCKET_ID_ADMIN_GROUPS = "assay_admins";
      process.env.POCKET_ID_SESSION_MAX_HOURS = value;

      runStartupChecks();

      expect(roleWarnings().some((w) => w.includes(`POCKET_ID_SESSION_MAX_HOURS="${value}"`) && w.includes("24"))).toBe(true);
    });

    it("does not warn when Pocket ID, the admin group and the cap are set", () => {
      pocketId();
      process.env.POCKET_ID_ADMIN_GROUPS = "assay_admins";
      process.env.POCKET_ID_SESSION_MAX_HOURS = "8";

      runStartupChecks();

      expect(roleWarnings()).toHaveLength(0);
    });

    it("does not warn with none of them set", () => {
      runStartupChecks();

      expect(roleWarnings()).toHaveLength(0);
    });
  });

  describe("sign-in switch cross-check", () => {
    it.each(["AUTH_EMAIL_PASSWORD_ENABLED", "AUTH_GUEST_ENABLED"])(
      "warns in production when %s is neither true nor false",
      (name) => {
        setMinimalCriticalVars();
        (process.env as Record<string, string>).NODE_ENV = "production";
        process.env[name] = "off";

        runStartupChecks();

        expect(warnings().some((w) => w.includes(`${name}="off"`) && w.includes("stays on"))).toBe(true);
      },
    );

    it.each(["true", " False ", undefined])("does not warn in production for %p", (value) => {
      setMinimalCriticalVars();
      (process.env as Record<string, string>).NODE_ENV = "production";
      if (value === undefined) delete process.env.AUTH_GUEST_ENABLED;
      else process.env.AUTH_GUEST_ENABLED = value;

      runStartupChecks();

      expect(warnings().filter((w) => w.includes("AUTH_GUEST_ENABLED"))).toHaveLength(0);
    });
  });

  describe("sign-in method cross-check", () => {
    const pocketId = () => {
      process.env.POCKET_ID_ISSUER = "https://id.example.com";
      process.env.POCKET_ID_CLIENT_ID = "client";
      process.env.POCKET_ID_CLIENT_SECRET = "secret";
    };

    it("does not recommend the LinkedIn variables when Pocket ID is configured", () => {
      setMinimalCriticalVars();
      pocketId();
      delete process.env.LINKEDIN_CLIENT_ID;
      delete process.env.LINKEDIN_CLIENT_SECRET;

      runStartupChecks();

      expect(warnings().filter((w) => w.includes("LINKEDIN_CLIENT"))).toHaveLength(0);
    });

    it("warns that nobody can sign in when email and password is off and no provider is enabled", () => {
      setMinimalCriticalVars();
      process.env.AUTH_EMAIL_PASSWORD_ENABLED = "false";
      for (const name of [
        "POCKET_ID_ISSUER", "LINKEDIN_CLIENT_ID", "GOOGLE_CLIENT_ID", "GITHUB_CLIENT_ID",
        "FACEBOOK_CLIENT_ID", "TWITTER_CLIENT_ID",
      ]) delete process.env[name];

      runStartupChecks();

      expect(warnings().some((w) => w.includes("nobody can sign in"))).toBe(true);
    });

    it("does not warn about sign-in while a provider is enabled", () => {
      setMinimalCriticalVars();
      process.env.AUTH_EMAIL_PASSWORD_ENABLED = "false";
      pocketId();

      runStartupChecks();

      expect(warnings().filter((w) => w.includes("nobody can sign in"))).toHaveLength(0);
    });
  });

  describe("recommended environment variables", () => {
    it("warns about missing recommended vars", () => {
      setMinimalCriticalVars();
      // Remove some recommended vars
      delete process.env.BETTER_AUTH_URL;
      delete process.env.LINKEDIN_CLIENT_ID;
      delete process.env.STRIPE_SECRET_KEY;

      runStartupChecks();

      // Should warn with count of missing vars
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("Missing recommended environment variables"),
      );
    });

    it("logs impact description for missing recommended vars", () => {
      setMinimalCriticalVars();
      delete process.env.LINKEDIN_CLIENT_ID;

      runStartupChecks();

      // Should log the impact of missing LINKEDIN_CLIENT_ID
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("LINKEDIN_CLIENT_ID"),
      );
    });

    it("does not warn when all recommended vars are set", () => {
      setMinimalCriticalVars();
      // Set all recommended vars
      process.env.BETTER_AUTH_URL = "http://localhost:8443";
      process.env.LINKEDIN_CLIENT_ID = "test-id";
      process.env.LINKEDIN_CLIENT_SECRET = "test-secret";
      process.env.STRIPE_SECRET_KEY = "sk_test_123";
      process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_123";
      process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = "pk_test_123";
      process.env.RESEND_API_KEY = "re_test_123";
      process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";
      process.env.NEXT_PUBLIC_APP_URL = "https://hust.so";
      // Also set AI keys to suppress that warning
      process.env.OPENROUTER_API_KEY = "or-test-key";

      runStartupChecks();

      // Filter for the "Missing recommended" warning specifically
      const recommendedWarnings = warnSpy.mock.calls.filter(
        (args: unknown[]) =>
          typeof args[0] === "string" &&
          args[0].includes("Missing recommended"),
      );
      expect(recommendedWarnings).toHaveLength(0);
    });
  });

  describe("optional environment variables", () => {
    it("logs info about missing optional vars", () => {
      setMinimalCriticalVars();
      // Remove all optional vars
      delete process.env.OPENROUTER_API_KEY;
      delete process.env.ANTHROPIC_API_KEY;
      delete process.env.LANGFUSE_PUBLIC_KEY;
      delete process.env.LANGFUSE_SECRET_KEY;
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;
      delete process.env.TRIGGER_SECRET_KEY;
      delete process.env.EVER_JOBS_API_URL;
      delete process.env.EVER_JOBS_API_KEY;
      delete process.env.HEALTH_CHECK_TOKEN;
      delete process.env.BYOK_ENCRYPTION_KEY;

      runStartupChecks();

      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining("Optional environment variables not configured"),
      );
    });
  });

  describe("idempotency", () => {
    it("can be called multiple times without error", () => {
      setMinimalCriticalVars();

      expect(() => {
        runStartupChecks();
        runStartupChecks();
        runStartupChecks();
      }).not.toThrow();
    });
  });

  describe("startup log messages", () => {
    it("logs 'Running startup checks...' at the beginning", () => {
      setMinimalCriticalVars();
      runStartupChecks();

      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining("Running startup checks"),
      );
    });

    it("logs 'Startup checks passed.' on success", () => {
      setMinimalCriticalVars();
      runStartupChecks();

      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining("Startup checks passed"),
      );
    });

    it("does not log 'Startup checks passed.' on failure", () => {
      delete process.env.DATABASE_URL;
      delete process.env.BETTER_AUTH_SECRET;

      try {
        runStartupChecks();
      } catch {
        // expected
      }

      const passedMessages = logSpy.mock.calls.filter(
        (args: unknown[]) =>
          typeof args[0] === "string" &&
          args[0].includes("Startup checks passed"),
      );
      expect(passedMessages).toHaveLength(0);
    });
  });
});
