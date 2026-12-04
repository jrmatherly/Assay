import {
  POCKET_ID_PROVIDER_ID,
  SOCIAL_PROVIDER_IDS,
  type SignInProviderId,
} from "@ever-hust/auth/providers";

/** The answer of GET /api/auth-providers. */
export interface AuthProviders {
  providers: SignInProviderId[];
  emailPassword: boolean;
  guest: boolean;
}

const KNOWN_PROVIDERS: readonly SignInProviderId[] = [POCKET_ID_PROVIDER_ID, ...SOCIAL_PROVIDER_IDS];

/** Reads the route's answer. Anything missing or malformed keeps today's behaviour: email and password and guests on. */
export function parseAuthProviders(data: unknown): AuthProviders {
  const raw = (data ?? {}) as Partial<Record<keyof AuthProviders, unknown>>;
  const providers = Array.isArray(raw.providers)
    ? KNOWN_PROVIDERS.filter((id) => (raw.providers as unknown[]).includes(id))
    : [];
  return {
    providers,
    emailPassword: raw.emailPassword !== false,
    guest: raw.guest !== false,
  };
}

/** Fetches /api/auth-providers. Never throws: a failed request reads as today's defaults with no provider. */
export async function loadAuthProviders(signal?: AbortSignal): Promise<AuthProviders> {
  try {
    const res = await fetch("/api/auth-providers", { signal });
    return parseAuthProviders(res.ok ? await res.json() : null);
  } catch {
    return parseAuthProviders(null);
  }
}

export interface SignInOptions {
  /** The full-width button: Pocket ID when enabled, else LinkedIn when enabled. */
  primary: SignInProviderId | null;
  /** The compact icon row, in login-page order. */
  secondary: SignInProviderId[];
  /** "First time? Continue with LinkedIn to create your account." */
  firstTimeLine: boolean;
  /** The email form with its sign-up toggle and forgot-password link. */
  emailForm: boolean;
  /** The "or use email" separator. */
  separator: boolean;
  /** Nothing to offer: email and password is off and no provider is enabled. */
  noSignIn: boolean;
  onboardingLinkedInStep: boolean;
  setPasswordCard: boolean;
}

export function signInOptions({ providers, emailPassword }: AuthProviders): SignInOptions {
  const primary = providers.includes(POCKET_ID_PROVIDER_ID)
    ? POCKET_ID_PROVIDER_ID
    : providers.includes("linkedin")
      ? "linkedin"
      : null;
  return {
    primary,
    secondary: providers.filter((id) => id !== primary),
    firstTimeLine: primary === "linkedin",
    emailForm: emailPassword,
    separator: emailPassword && providers.length > 0,
    noSignIn: !emailPassword && providers.length === 0,
    onboardingLinkedInStep: providers.includes("linkedin"),
    setPasswordCard: emailPassword,
  };
}

/** Rows of the connected-accounts card: the enabled providers plus any the user already has. */
export function connectedAccountProviders(
  { providers }: AuthProviders,
  connected: readonly string[],
): SignInProviderId[] {
  return KNOWN_PROVIDERS.filter((id) => providers.includes(id) || connected.includes(id));
}
