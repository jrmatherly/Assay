/** What the login, settings and onboarding screens offer, from the /api/auth-providers answer. */
import {
  connectedAccountProviders,
  parseAuthProviders,
  signInOptions,
  type AuthProviders,
} from "../sign-in-options";

const TODAY: AuthProviders = { providers: ["linkedin"], emailPassword: true, guest: true };
const POCKET_AND_EMAIL: AuthProviders = { providers: ["pocket-id", "linkedin"], emailPassword: true, guest: true };
const POCKET_ONLY: AuthProviders = { providers: ["pocket-id"], emailPassword: false, guest: false };
const NOTHING: AuthProviders = { providers: [], emailPassword: false, guest: true };

describe("signInOptions", () => {
  it("gives today's login page for today's default answer", () => {
    expect(signInOptions(TODAY)).toEqual({
      primary: "linkedin",
      secondary: [],
      firstTimeLine: true,
      emailForm: true,
      separator: true,
      noSignIn: false,
      onboardingLinkedInStep: true,
      setPasswordCard: true,
    });
  });

  it("keeps the other providers in the icon row, in login-page order", () => {
    const options = signInOptions({ providers: ["linkedin", "google", "github"], emailPassword: true, guest: true });
    expect(options.primary).toBe("linkedin");
    expect(options.secondary).toEqual(["google", "github"]);
  });

  it("puts Pocket ID in the primary slot and LinkedIn in the icon row", () => {
    const options = signInOptions(POCKET_AND_EMAIL);
    expect(options.primary).toBe("pocket-id");
    expect(options.secondary).toEqual(["linkedin"]);
    expect(options.firstTimeLine).toBe(false);
    expect(options.emailForm).toBe(true);
    expect(options.separator).toBe(true);
  });

  it("hides the email form, separator, LinkedIn step and set-password card with email and password off", () => {
    expect(signInOptions(POCKET_ONLY)).toEqual({
      primary: "pocket-id",
      secondary: [],
      firstTimeLine: false,
      emailForm: false,
      separator: false,
      noSignIn: false,
      onboardingLinkedInStep: false,
      setPasswordCard: false,
    });
  });

  it("shows the email form without a separator when no provider is enabled", () => {
    const options = signInOptions({ providers: [], emailPassword: true, guest: true });
    expect(options.primary).toBeNull();
    expect(options.emailForm).toBe(true);
    expect(options.separator).toBe(false);
    expect(options.noSignIn).toBe(false);
  });

  it("says there is no way to sign in when email and password is off and no provider is enabled", () => {
    const options = signInOptions(NOTHING);
    expect(options.primary).toBeNull();
    expect(options.emailForm).toBe(false);
    expect(options.noSignIn).toBe(true);
  });
});

describe("connectedAccountProviders", () => {
  it("lists only the enabled providers", () => {
    expect(connectedAccountProviders(TODAY, [])).toEqual(["linkedin"]);
    expect(connectedAccountProviders(POCKET_ONLY, ["credential"])).toEqual(["pocket-id"]);
  });

  it("keeps a provider the user already has even when it is no longer enabled", () => {
    expect(connectedAccountProviders(POCKET_ONLY, ["credential", "linkedin"])).toEqual(["pocket-id", "linkedin"]);
  });
});

describe("parseAuthProviders", () => {
  it("reads the route's answer and drops unknown provider ids", () => {
    expect(parseAuthProviders({ providers: ["pocket-id", "myspace", "google"], emailPassword: false, guest: false }))
      .toEqual({ providers: ["pocket-id", "google"], emailPassword: false, guest: false });
  });

  it("falls back to today's behaviour for a missing or malformed answer", () => {
    expect(parseAuthProviders(null)).toEqual({ providers: [], emailPassword: true, guest: true });
    expect(parseAuthProviders({ providers: "linkedin", emailPassword: "no" }))
      .toEqual({ providers: [], emailPassword: true, guest: true });
  });
});
