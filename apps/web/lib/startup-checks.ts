/**
 * Startup validation checks for production readiness.
 *
 * Call `runStartupChecks()` from `instrumentation.ts` to validate
 * environment configuration on server startup. Critical missing vars
 * will throw (preventing boot), while optional-but-recommended vars
 * log warnings.
 */

import { resolveEmailProvider } from "@ever-hust/email/provider";
import {
  getEnabledSocialProviders,
  getPocketIdConfig,
  isEmailPasswordEnabled,
} from "@ever-hust/auth/providers";
import { getPocketIdRoleGroups, getPocketIdSessionMaxHours } from "@ever-hust/auth/pocket-id-role";
import { getInvalidTrustedProxies, getTrustedProxies } from "@ever-hust/auth/client-ip";

const LOG_PREFIX = "[startup]";

// ---------------------------------------------------------------------------
// Environment variable definitions
// ---------------------------------------------------------------------------

/** Env vars that the application cannot function without. */
const CRITICAL_ENV_VARS = [
  "DATABASE_URL",
  "BETTER_AUTH_SECRET",
] as const;

/**
 * Env vars that are not strictly required to boot but whose absence
 * will degrade important functionality. Each entry has a human-readable
 * description of what is affected.
 */
const RECOMMENDED_ENV_VARS: ReadonlyArray<{ name: string; impact: string }> = [
  { name: "BETTER_AUTH_URL", impact: "Auth callbacks may use wrong host" },
  { name: "LINKEDIN_CLIENT_ID", impact: "LinkedIn OAuth login will not work" },
  { name: "LINKEDIN_CLIENT_SECRET", impact: "LinkedIn OAuth login will not work" },
  { name: "STRIPE_SECRET_KEY", impact: "Subscription billing will not work" },
  { name: "STRIPE_WEBHOOK_SECRET", impact: "Stripe webhook verification will fail" },
  { name: "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", impact: "Client-side Stripe checkout will not work" },
  { name: "NEXT_PUBLIC_SUPABASE_URL", impact: "Supabase Realtime and Storage will not work" },
  { name: "NEXT_PUBLIC_SUPABASE_ANON_KEY", impact: "Supabase client-side access will not work" },
  { name: "NEXT_PUBLIC_APP_URL", impact: "Email links and OAuth callbacks may use incorrect host" },
];

/**
 * Env vars that enhance the platform but are entirely optional.
 * Only logged at debug level.
 */
const OPTIONAL_ENV_VARS: ReadonlyArray<{ name: string; feature: string }> = [
  { name: "OPENROUTER_API_KEY", feature: "OpenRouter AI model routing" },
  { name: "ANTHROPIC_API_KEY", feature: "Direct Anthropic API access" },
  { name: "LANGFUSE_PUBLIC_KEY", feature: "Langfuse AI observability tracing" },
  { name: "LANGFUSE_SECRET_KEY", feature: "Langfuse AI observability tracing" },
  { name: "UPSTASH_REDIS_REST_URL", feature: "Distributed rate limiting (falls back to in-memory)" },
  { name: "UPSTASH_REDIS_REST_TOKEN", feature: "Distributed rate limiting (falls back to in-memory)" },
  { name: "TRIGGER_SECRET_KEY", feature: "Trigger.dev background jobs" },
  { name: "EVER_JOBS_API_KEY", feature: "Ever Jobs external API integration" },
  { name: "HEALTH_CHECK_TOKEN", feature: "Authenticated health check endpoint" },
  { name: "BYOK_ENCRYPTION_KEY", feature: "User API key encryption (BYOK)" },
];

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

function validateCriticalEnvVars(): string[] {
  const missing: string[] = [];
  for (const name of CRITICAL_ENV_VARS) {
    if (!process.env[name]) {
      missing.push(name);
    }
  }
  return missing;
}

function warnRecommendedEnvVars(): void {
  // With Pocket ID configured, LinkedIn is one optional provider among others.
  const pocketId = getPocketIdConfig() !== null;
  const missing = RECOMMENDED_ENV_VARS.filter(
    (v) => !process.env[v.name] && !(pocketId && v.name.startsWith("LINKEDIN_")),
  );
  if (missing.length === 0) return;

  console.warn(
    `${LOG_PREFIX} Missing recommended environment variables (${missing.length}):`,
  );
  for (const { name, impact } of missing) {
    console.warn(`  - ${name}: ${impact}`);
  }
}

function logOptionalEnvVars(): void {
  const missing = OPTIONAL_ENV_VARS.filter((v) => !process.env[v.name]);
  if (missing.length === 0) return;

  console.log(
    `${LOG_PREFIX} Optional environment variables not configured (${missing.length}):`,
  );
  for (const { name, feature } of missing) {
    console.log(`  - ${name}: ${feature}`);
  }
}

function validateAiProvider(): void {
  if (!process.env.OPENROUTER_API_KEY && !process.env.ANTHROPIC_API_KEY) {
    console.warn(
      `${LOG_PREFIX} WARNING: Neither OPENROUTER_API_KEY nor ANTHROPIC_API_KEY is set. ` +
        "AI features will not work.",
    );
  }
}

function validateEmailProvider(): void {
  if (resolveEmailProvider() === null) {
    console.warn(
      `${LOG_PREFIX} WARNING: No email provider is configured (set RESEND_API_KEY, or SMTP_HOST). ` +
        "Transactional emails will not be sent.",
    );
  }
}

function validateJobsApi(): void {
  if (!process.env.EVER_JOBS_API_URL?.trim()) {
    console.warn(`${LOG_PREFIX} WARNING: EVER_JOBS_API_URL is not set. Job sync will not run.`);
  }
}

function validateClientAddress(): void {
  const header = process.env.CLIENT_IP_HEADER?.trim();
  if (header) {
    try {
      new Headers().get(header);
    } catch {
      // Headers.get throws on such a name, which would be a 500 on every rate-limited public route.
      const message = `${LOG_PREFIX} FATAL: CLIENT_IP_HEADER "${header}" is not a valid HTTP header name.`;
      console.error(message);
      throw new Error(message);
    }
  }
  const invalid = getInvalidTrustedProxies();
  if (invalid.length > 0) {
    // better-auth would skip them, and with none left trust no proxy at all.
    const message =
      `${LOG_PREFIX} FATAL: CLIENT_IP_TRUSTED_PROXIES holds entries that are not an IP address or ` +
      `CIDR range: ${invalid.join(", ")}.`;
    console.error(message);
    throw new Error(message);
  }
  if (process.env.NODE_ENV !== "production") return;
  const trustedProxies = getTrustedProxies().length > 0;
  if (header && trustedProxies) {
    console.warn(
      `${LOG_PREFIX} WARNING: CLIENT_IP_HEADER and CLIENT_IP_TRUSTED_PROXIES are both set. The header ` +
        "is read first, so a client on any path that does not strip it picks its own rate-limit bucket. " +
        "See docs/internal/RATE_LIMITING.md.",
    );
  } else if (!header && !trustedProxies) {
    console.warn(
      `${LOG_PREFIX} WARNING: Neither CLIENT_IP_HEADER nor CLIENT_IP_TRUSTED_PROXIES is set. Rate limits ` +
        "trust the first X-Forwarded-For entry, which any client can set. See docs/internal/RATE_LIMITING.md.",
    );
  }
}

function validatePocketIdIssuer(): void {
  const issuer = process.env.POCKET_ID_ISSUER?.trim();
  if (process.env.NODE_ENV === "production" && issuer && !issuer.startsWith("https://")) {
    console.warn(
      `${LOG_PREFIX} WARNING: POCKET_ID_ISSUER is not an https URL. Anyone on the network path ` +
        "can serve the discovery document, and with it the sign-in endpoints and keys.",
    );
  }
}

function validatePocketIdRoleGroups(): void {
  const groups = getPocketIdRoleGroups();
  if (!groups) return;
  if (getPocketIdConfig() === null) {
    console.warn(
      `${LOG_PREFIX} WARNING: POCKET_ID_ADMIN_GROUPS or POCKET_ID_RECRUITER_GROUPS is set, but Pocket ID ` +
        "is not configured: users with a Pocket ID account are still capped, dropped to user at each sign-in " +
        "and the admin page can only set them to user. Unset both keys.",
    );
  }
  if (groups.admin.length === 0) {
    console.warn(
      `${LOG_PREFIX} WARNING: POCKET_ID_ADMIN_GROUPS is empty, so no Pocket ID user can be an admin, ` +
        "and the admin page can only set a Pocket ID user's role to user.",
    );
  }
  const hours = process.env.POCKET_ID_SESSION_MAX_HOURS?.trim();
  if (hours && getPocketIdSessionMaxHours() !== Number(hours)) {
    console.warn(
      `${LOG_PREFIX} WARNING: POCKET_ID_SESSION_MAX_HOURS="${hours}" is not a number over 0 and at most 168, ` +
        "so Pocket ID sessions end 24 hours after sign-in.",
    );
  }
}

/** Only the literal `false` turns a sign-in switch off, so a typo such as `off` leaves it on. */
function validateSignInSwitches(): void {
  if (process.env.NODE_ENV !== "production") return;
  const switches = {
    AUTH_EMAIL_PASSWORD_ENABLED: process.env.AUTH_EMAIL_PASSWORD_ENABLED,
    AUTH_GUEST_ENABLED: process.env.AUTH_GUEST_ENABLED,
  };
  for (const [name, raw] of Object.entries(switches)) {
    const value = raw?.trim().toLowerCase();
    if (value && value !== "true" && value !== "false") {
      console.warn(`${LOG_PREFIX} WARNING: ${name}="${raw}" is neither true nor false, so it stays on.`);
    }
  }
}

function validateSignInMethods(): void {
  if (!isEmailPasswordEnabled() && getEnabledSocialProviders().length === 0) {
    console.warn(
      `${LOG_PREFIX} WARNING: AUTH_EMAIL_PASSWORD_ENABLED is false and no sign-in provider is ` +
        "configured, so nobody can sign in. Configure Pocket ID or another provider.",
    );
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Run all startup validation checks.
 *
 * - Throws if critical env vars are missing (prevents server boot).
 * - Logs warnings for recommended-but-missing vars.
 * - Logs info for optional vars.
 *
 * Safe to call multiple times (idempotent).
 */
export function runStartupChecks(): void {
  console.log(`${LOG_PREFIX} Running startup checks...`);

  // 1. Critical env vars — fail fast
  const missingCritical = validateCriticalEnvVars();
  if (missingCritical.length > 0) {
    const message =
      `${LOG_PREFIX} FATAL: Missing critical environment variables: ${missingCritical.join(", ")}. ` +
      "The application cannot start. See .env.example for reference.";
    console.error(message);
    throw new Error(message);
  }

  // 2. Validate BETTER_AUTH_SECRET strength
  const authSecret = process.env.BETTER_AUTH_SECRET ?? "";
  if (authSecret.length < 32) {
    console.warn(
      `${LOG_PREFIX} WARNING: BETTER_AUTH_SECRET is only ${authSecret.length} characters. ` +
        "A minimum of 32 characters is strongly recommended for production security.",
    );
  }

  // 3. AI provider cross-check
  validateAiProvider();
  validateEmailProvider();
  validateJobsApi();
  validateClientAddress();
  validatePocketIdIssuer();
  validatePocketIdRoleGroups();
  validateSignInSwitches();
  validateSignInMethods();

  // 4. Recommended env vars — warn but continue
  warnRecommendedEnvVars();

  // 5. Optional env vars — informational
  logOptionalEnvVars();

  console.log(`${LOG_PREFIX} Startup checks passed.`);
}
