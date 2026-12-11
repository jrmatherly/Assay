import type { GenericOAuthConfig } from "better-auth/plugins";
import { getPocketIdRoleGroups } from "./pocket-id-role";

/**
 * Social sign-in providers and the env vars each needs. A provider is only
 * registered with Better Auth (and only shown on the login page) when both its
 * client id and secret are set — otherwise its button fails with
 * CLIENT_ID_AND_SECRET_REQUIRED or redirects to the provider with an empty
 * client_id.
 */
export const SOCIAL_PROVIDERS = {
  linkedin: { clientId: "LINKEDIN_CLIENT_ID", clientSecret: "LINKEDIN_CLIENT_SECRET" },
  google: { clientId: "GOOGLE_CLIENT_ID", clientSecret: "GOOGLE_CLIENT_SECRET" },
  github: { clientId: "GITHUB_CLIENT_ID", clientSecret: "GITHUB_CLIENT_SECRET" },
  facebook: { clientId: "FACEBOOK_CLIENT_ID", clientSecret: "FACEBOOK_CLIENT_SECRET" },
  twitter: { clientId: "TWITTER_CLIENT_ID", clientSecret: "TWITTER_CLIENT_SECRET" },
} as const;

export type SocialProviderId = keyof typeof SOCIAL_PROVIDERS;

export const SOCIAL_PROVIDER_IDS = Object.keys(SOCIAL_PROVIDERS) as SocialProviderId[];

/** Client credentials for a provider, or null when either is missing. */
export function getProviderCredentials(
  id: SocialProviderId,
  env: Record<string, string | undefined> = process.env,
): { clientId: string; clientSecret: string } | null {
  const clientId = env[SOCIAL_PROVIDERS[id].clientId]?.trim();
  const clientSecret = env[SOCIAL_PROVIDERS[id].clientSecret]?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export const POCKET_ID_PROVIDER_ID = "pocket-id";

export type SignInProviderId = SocialProviderId | typeof POCKET_ID_PROVIDER_ID;

/** Whether a better-auth endpoint context is the Pocket ID OAuth callback (every provider shares its path). */
export function isPocketIdCallback(ctx: { path?: string; params?: Record<string, unknown> } | null | undefined): boolean {
  return ctx?.path === "/callback/:id" && ctx.params?.id === POCKET_ID_PROVIDER_ID;
}

/**
 * Pocket ID (OIDC) through better-auth's genericOAuth plugin, or null unless
 * POCKET_ID_ISSUER, POCKET_ID_CLIENT_ID and POCKET_ID_CLIENT_SECRET are all set.
 */
export function getPocketIdConfig(
  env: Record<string, string | undefined> = process.env,
): GenericOAuthConfig<typeof POCKET_ID_PROVIDER_ID> | null {
  const issuer = env.POCKET_ID_ISSUER?.trim().replace(/\/+$/, "");
  const clientId = env.POCKET_ID_CLIENT_ID?.trim();
  const clientSecret = env.POCKET_ID_CLIENT_SECRET?.trim();
  if (!issuer || !clientId || !clientSecret) return null;
  return {
    providerId: POCKET_ID_PROVIDER_ID,
    discoveryUrl: `${issuer}/.well-known/openid-configuration`,
    clientId,
    clientSecret,
    // The groups claim carries the group names roles come from (pocket-id-role.ts).
    scopes: ["openid", "profile", "email", ...(getPocketIdRoleGroups(env) ? ["groups"] : [])],
    // Without this a discovery document lacking issuer or jwks_uri means unverified ID tokens.
    requireIdTokenVerification: true,
    // Sign-out ends the Assay session only (spec D10).
    disableProviderLogout: true,
    // Pocket ID admits only users its admin created, who cannot change their own email (spec D14).
    mapProfileToUser: () => ({ emailVerified: true }),
  };
}

/** Email and password sign-in. Anything but AUTH_EMAIL_PASSWORD_ENABLED=false means on. */
export function isEmailPasswordEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AUTH_EMAIL_PASSWORD_ENABLED?.trim().toLowerCase() !== "false";
}

/** Guest (anonymous) sign-in. Anything but AUTH_GUEST_ENABLED=false means on. */
export function isGuestEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AUTH_GUEST_ENABLED?.trim().toLowerCase() !== "false";
}

/** Providers with credentials configured, in login-page order. */
export function getEnabledSocialProviders(
  env: Record<string, string | undefined> = process.env,
): SignInProviderId[] {
  const pocketId: SignInProviderId[] = getPocketIdConfig(env) ? [POCKET_ID_PROVIDER_ID] : [];
  return [...pocketId, ...SOCIAL_PROVIDER_IDS.filter((id) => getProviderCredentials(id, env) !== null)];
}
