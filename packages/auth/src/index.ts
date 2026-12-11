import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { anonymous, genericOAuth } from "better-auth/plugins";
import { db } from "@ever-hust/db/client";
import * as schema from "@ever-hust/db/schema";
import type { UserRole } from "@ever-hust/db/schema";
import { deleteUserFiles } from "@ever-hust/supabase/storage";
import { anonymousSelfDeleteGuard } from "./anonymous-self-delete-guard";
import { emailGreetingName } from "./email-greeting-name";
import { linkAnonymousUser } from "./link-anonymous-user";
import { migrateAnonymousUserData } from "./migrate-anonymous-user";
import { getPocketIdRoleGroups, getPocketIdSessionMaxHours, roleFromGroups } from "./pocket-id-role";
import {
  getPocketIdConfig,
  getProviderCredentials,
  isEmailPasswordEnabled,
  isGuestEnabled,
  isPocketIdCallback,
  POCKET_ID_PROVIDER_ID,
} from "./providers";
import { userAdditionalFields } from "./user-fields";

const linkedinCredentials = getProviderCredentials("linkedin");
const githubCredentials = getProviderCredentials("github");
const googleCredentials = getProviderCredentials("google");
const facebookCredentials = getProviderCredentials("facebook");
const twitterCredentials = getProviderCredentials("twitter");
const pocketIdConfig = getPocketIdConfig();
const clientIpHeader = process.env.CLIENT_IP_HEADER?.trim();
const emailPasswordEnabled = isEmailPasswordEnabled();
const guestEnabled = isGuestEnabled();
const pocketIdRoleGroups = getPocketIdRoleGroups();
const pocketIdSessionMaxMs = getPocketIdSessionMaxHours() * 3600_000;

/** What the role hooks need of better-auth's internal adapter. */
type RoleStore = {
  findUserById(id: string): Promise<object | null>;
  findAccounts(userId: string): Promise<{ providerId: string }[]>;
  updateUser(id: string, data: { role: UserRole }): Promise<unknown>;
};
type HookContext = {
  path?: string;
  params?: Record<string, unknown>;
  context: { internalAdapter: RoleStore; session?: { session: { userId: string; createdAt: Date } } | null };
} | null;

// A database hook's context is null outside an endpoint.
const roleStore = async (ctx: HookContext): Promise<RoleStore> =>
  ctx?.context.internalAdapter ?? (await auth.$context).internalAdapter;

async function setRole(store: RoleStore, userId: string, role: UserRole): Promise<void> {
  const user = (await store.findUserById(userId)) as { role?: string } | null;
  // Gone when the account is deleted with its user.
  if (!user || user.role === role) return;
  const old = user.role;
  await store.updateUser(userId, { role });
  console.info(`[auth] role ${old} -> ${role} for user ${userId}`);
}

/**
 * At the Pocket ID callback (sign-in or linking), sets the user's role from the groups claim of the ID
 * token just stored on their account. Other writes of that row (a token refresh, an ID token sent to
 * sign-in/social or link-social) can carry a stale token, so they leave the role alone.
 */
async function applyPocketIdRole(
  account: { providerId: string; userId: string; idToken?: string | null },
  ctx: HookContext,
): Promise<void> {
  if (!pocketIdRoleGroups || account.providerId !== POCKET_ID_PROVIDER_ID || !isPocketIdCallback(ctx)) return;
  // Unreachable while requireIdTokenVerification keeps a stored token; a guard if that changes.
  if (typeof account.idToken !== "string") {
    return void console.warn("[auth] Pocket ID sign-in without an ID token; role unchanged");
  }
  // genericOAuth verified the token's signature, issuer, audience and nonce before storing it.
  const claims = JSON.parse(Buffer.from(account.idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as {
    groups?: unknown;
    exp?: number;
  };
  // A callback whose token response has no ID token keeps the stored one; an expired one is stale.
  if (typeof claims.exp !== "number" || claims.exp * 1000 <= Date.now()) {
    return void console.warn("[auth] Pocket ID sign-in kept an expired ID token; role unchanged");
  }
  const role = roleFromGroups(claims.groups, pocketIdRoleGroups);
  if (!role) return void console.warn("[auth] Pocket ID sign-in without a groups claim; role unchanged");
  await setRole(await roleStore(ctx), account.userId, role);
}

const hasPocketIdAccount = async (store: RoleStore, userId: string) =>
  (await store.findAccounts(userId)).some((a) => a.providerId === POCKET_ID_PROVIDER_ID);

/**
 * With role groups set, a session of a user who has a Pocket ID account ends a fixed time after it
 * starts, so a group change takes effect. A session started any other way drops their role to user:
 * a role from Pocket ID must not outlive a Pocket ID sign-in. Guests have no Pocket ID account.
 */
async function capPocketIdSession<T extends { userId: string; expiresAt: Date }>(
  session: T,
  ctx: HookContext,
): Promise<{ data: T } | undefined> {
  if (!pocketIdRoleGroups) return;
  const store = await roleStore(ctx);
  if (!(await hasPocketIdAccount(store, session.userId))) return;
  if (!isPocketIdCallback(ctx)) await setRole(store, session.userId, "user");
  const cap = new Date(Date.now() + pocketIdSessionMaxMs);
  return { data: { ...session, expiresAt: session.expiresAt < cap ? session.expiresAt : cap } };
}

/** A refresh moves expiresAt forward; keep it within the cap from the session's start. */
async function clampPocketIdSessionRefresh<T extends { expiresAt?: Date }>(
  data: T,
  ctx: HookContext,
): Promise<{ data: T } | undefined> {
  // Other updates (update-session) carry no expiresAt; without the current session there is no start to clamp to.
  const current = ctx?.context.session?.session;
  if (!pocketIdRoleGroups || !data.expiresAt || !current) return;
  if (!(await hasPocketIdAccount(await roleStore(ctx), current.userId))) return;
  const cap = new Date(new Date(current.createdAt).getTime() + pocketIdSessionMaxMs);
  return { data: { ...data, expiresAt: data.expiresAt < cap ? data.expiresAt : cap } };
}

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      ...schema,
      // BetterAuth expects singular model names; our Drizzle schema uses plural
      user: schema.users,
      session: schema.sessions,
      account: schema.accounts,
      verification: schema.verifications,
    },
  }),

  // Declare custom columns on the users table so Better Auth can persist them
  user: {
    additionalFields: userAdditionalFields,
  },
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,

  // Failed OAuth callbacks land on the login page (which shows the error)
  // instead of the default `/?error=…`, whose redirect to /login drops it.
  onAPIError: {
    errorURL: "/login",
  },

  // The proxy-set header the app's own rate limits use (apps/web/lib/client-ip.ts). Without it
  // better-auth trusts only a single-entry X-Forwarded-For and otherwise shares one bucket per path.
  ...(clientIpHeader && {
    advanced: { ipAddress: { ipAddressHeaders: [clientIpHeader] } },
  }),

  // emailAndPassword.enabled=false does not stop the password routes, and the anonymous plugin
  // stays registered when guests are off: it adds isAnonymous for guests who already exist.
  disabledPaths: [
    ...(emailPasswordEnabled ? [] : ["/request-password-reset", "/reset-password", "/change-password"]),
    ...(guestEnabled ? [] : ["/sign-in/anonymous"]),
  ],

  // ---------------------------------------------------------------------------
  // Email & Password authentication (fallback for users without social accounts)
  // ---------------------------------------------------------------------------
  emailAndPassword: {
    enabled: emailPasswordEnabled,
    autoSignIn: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    requireEmailVerification: true,
    sendResetPassword: async ({ user, url }) => {
      // The React Email template escapes the name; sign-up accepts any name, so
      // it must never go into raw HTML. emailGreetingName only prints it once the
      // address is verified.
      try {
        const { sendPasswordResetEmail } = await import("@ever-hust/email");
        await sendPasswordResetEmail({
          to: user.email,
          userName: emailGreetingName(user),
          resetUrl: url,
        });
      } catch (error) {
        console.error(
          `[Auth] Failed to send password reset email to ${user.email}:`,
          error instanceof Error ? error.message : error
        );
      }
    },
  },

  // ---------------------------------------------------------------------------
  // Email verification — only applies to email/password sign-ups
  // ---------------------------------------------------------------------------
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    expiresIn: 60 * 60 * 24, // 24 hours
    sendVerificationEmail: async ({ user, url }) => {
      // Sent at sign-up, before the address is verified: no sign-up name in it.
      try {
        const { sendVerificationEmail: sendEmail } = await import("@ever-hust/email");
        await sendEmail({
          to: user.email,
          userName: emailGreetingName(user),
          verificationUrl: url,
        });
      } catch (error) {
        console.error(
          `[Auth] Failed to send verification email to ${user.email}:`,
          error instanceof Error ? error.message : error
        );
      }
    },
  },

  // ---------------------------------------------------------------------------
  // Account linking: allows users who registered with LinkedIn to later log in
  // with GitHub (or other providers) by matching on verified email.
  // ---------------------------------------------------------------------------
  account: {
    accountLinking: {
      enabled: true,
      trustedProviders: [
        "linkedin",
        "github",
        "google",
        "facebook",
        "twitter",
        ...(pocketIdConfig ? [pocketIdConfig.providerId] : []),
      ],
    },
  },

  // Only providers with credentials are registered (see providers.ts); the
  // login page asks /api/auth-providers which ones to show.
  socialProviders: {
    ...(linkedinCredentials && {
      linkedin: {
        ...linkedinCredentials,
        scope: ["openid", "profile", "email"],
        mapProfileToUser: (profile) => {
          const raw = profile as unknown as Record<string, unknown>;
          return {
            name: profile.name,
            email: profile.email,
            image: profile.picture,
            linkedinId: profile.sub,
            linkedinData: raw,
            headline: (raw.headline as string) ?? null,
            photoUrl: profile.picture ?? null,
          };
        },
      },
    }),
    ...(githubCredentials && { github: githubCredentials }),
    ...(googleCredentials && { google: googleCredentials }),
    ...(facebookCredentials && { facebook: facebookCredentials }),
    ...(twitterCredentials && { twitter: twitterCredentials }),
  },
  session: {
    cookieCache: {
      enabled: true,
      maxAge: 60 * 5, // 5 minutes
    },
  },
  databaseHooks: {
    // Every Pocket ID sign-in writes the account row with the fresh ID token, new user or returning.
    account: {
      create: { after: (account, ctx) => applyPocketIdRole(account, ctx) },
      update: { after: (account, ctx) => applyPocketIdRole(account, ctx) },
      delete: {
        after: async (account, ctx) => {
          if (pocketIdRoleGroups && account.providerId === POCKET_ID_PROVIDER_ID) {
            await setRole(await roleStore(ctx), account.userId, "user");
          }
        },
      },
    },
    session: {
      create: { before: (session, ctx) => capPocketIdSession(session, ctx) },
      update: { before: (data, ctx) => clampPocketIdSessionRefresh(data, ctx) },
    },
    user: {
      create: {
        after: async (user) => {
          // Skip anonymous trial users — they carry a generated @hust.local email
          // and receive their own welcome when they convert to a real account.
          if ((user as { isAnonymous?: boolean }).isAnonymous) return;
          // Send welcome email to newly registered users (non-blocking). An
          // email/password sign-up is not verified yet, so it is greeted as "there".
          try {
            const { sendWelcomeEmail } = await import("@ever-hust/email");
            await sendWelcomeEmail({
              to: user.email,
              userName: emailGreetingName(user),
            });
          } catch (error) {
            // Log but don't block user creation if email fails
            console.error(
              `[Auth] Failed to send welcome email to ${user.email}:`,
              error instanceof Error ? error.message : error
            );
          }
        },
      },
    },
  },

  // A guest deletes their account through DELETE /api/user/account, which hands
  // their organizations to another member first. The anonymous plugin's own
  // POST /delete-anonymous-user would delete the guest row directly and cascade
  // to every organization they created, so it is refused here.
  hooks: {
    before: anonymousSelfDeleteGuard,
  },

  // ---------------------------------------------------------------------------
  // Anonymous "try it" sessions — frictionless trial from the marketing site
  // (hust.so). A guest gets a real session (generated <id>@hust.local email),
  // can use the AI chat immediately, and is prompted to sign up. On sign-up the
  // plugin links the account and linkAnonymousUser moves their work over,
  // organizations included, in one transaction and deletes the guest only once
  // that has committed, then deletes the guest's CVs and avatar from Storage.
  // The plugin's own delete is off: it ran even when the move failed, and
  // every table the guest owns cascades on that delete.
  // ---------------------------------------------------------------------------
  plugins: [
    anonymous({
      emailDomainName: "hust.local",
      disableDeleteAnonymousUser: true,
      onLinkAccount: async ({ anonymousUser, newUser, ctx }) => {
        await linkAnonymousUser(
          { anonymousUser, newUser },
          {
            migrate: (fromId, toId) =>
              migrateAnonymousUserData(db, fromId, toId),
            deleteGuest: (guestId) =>
              ctx.context.internalAdapter.deleteUser(guestId),
            deleteGuestFiles: (guestId) => deleteUserFiles(guestId),
          },
        );
      },
    }),
    ...(pocketIdConfig ? [genericOAuth({ config: [pocketIdConfig] })] : []),
  ],
});

export type Auth = typeof auth;
