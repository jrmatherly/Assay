import {
  getEnabledSocialProviders,
  getPocketIdConfig,
  getProviderCredentials,
  isEmailPasswordEnabled,
  isGuestEnabled,
} from "./providers";

describe.each([
  ["isEmailPasswordEnabled", isEmailPasswordEnabled, "AUTH_EMAIL_PASSWORD_ENABLED"],
  ["isGuestEnabled", isGuestEnabled, "AUTH_GUEST_ENABLED"],
] as const)("%s", (_name, isEnabled, setting) => {
  it.each(["false", "FALSE", " False "])("is off for %p", (value) => {
    expect(isEnabled({ [setting]: value })).toBe(false);
  });

  it.each([undefined, "", "true", "0", "no", "off", "falsey"])("is on for %p", (value) => {
    expect(isEnabled({ [setting]: value })).toBe(true);
  });
});

const POCKET_ID_ENV = {
  POCKET_ID_ISSUER: "https://id.example.com",
  POCKET_ID_CLIENT_ID: "pocket-client",
  POCKET_ID_CLIENT_SECRET: "pocket-secret",
};

describe("getPocketIdConfig", () => {
  it.each(["POCKET_ID_ISSUER", "POCKET_ID_CLIENT_ID", "POCKET_ID_CLIENT_SECRET"])(
    "is null when %s is missing or blank",
    (name) => {
      expect(getPocketIdConfig({ ...POCKET_ID_ENV, [name]: undefined })).toBeNull();
      expect(getPocketIdConfig({ ...POCKET_ID_ENV, [name]: "  " })).toBeNull();
    },
  );

  it.each(["https://id.example.com", "https://id.example.com/"])(
    "builds the discovery URL from the issuer %s",
    (issuer) => {
      expect(getPocketIdConfig({ ...POCKET_ID_ENV, POCKET_ID_ISSUER: issuer })).toMatchObject({
        providerId: "pocket-id",
        discoveryUrl: "https://id.example.com/.well-known/openid-configuration",
        clientId: "pocket-client",
        clientSecret: "pocket-secret",
        scopes: ["openid", "profile", "email"],
        disableProviderLogout: true,
        requireIdTokenVerification: true,
      });
    },
  );

  it.each([false, "false", undefined])(
    "maps every Pocket ID user as email-verified (email_verified: %p)",
    async (claim) => {
      const config = getPocketIdConfig(POCKET_ID_ENV)!;
      expect(
        await config.mapProfileToUser!({
          sub: "u1",
          email: "a@example.com",
          emailVerified: false,
          email_verified: claim,
        }),
      ).toMatchObject({ emailVerified: true });
    },
  );
});

describe("getEnabledSocialProviders", () => {
  it("lists pocket-id first only when all three Pocket ID settings are set", () => {
    const linkedin = { LINKEDIN_CLIENT_ID: "li-id", LINKEDIN_CLIENT_SECRET: "li-secret" };
    expect(getEnabledSocialProviders({ ...POCKET_ID_ENV, ...linkedin })).toEqual(["pocket-id", "linkedin"]);
    expect(
      getEnabledSocialProviders({ ...POCKET_ID_ENV, POCKET_ID_CLIENT_SECRET: "", ...linkedin }),
    ).toEqual(["linkedin"]);
  });

  it("lists only providers with both client id and secret", () => {
    expect(
      getEnabledSocialProviders({
        LINKEDIN_CLIENT_ID: "li-id",
        LINKEDIN_CLIENT_SECRET: "li-secret",
        GOOGLE_CLIENT_ID: "g-id", // secret missing
        GITHUB_CLIENT_SECRET: "gh-secret", // id missing
      }),
    ).toEqual(["linkedin"]);
  });

  it("treats blank values as missing", () => {
    expect(
      getEnabledSocialProviders({ GITHUB_CLIENT_ID: " ", GITHUB_CLIENT_SECRET: "x" }),
    ).toEqual([]);
  });

  it("keeps login-page order", () => {
    const env = Object.fromEntries(
      ["TWITTER", "GITHUB", "LINKEDIN"].flatMap((p) => [
        [`${p}_CLIENT_ID`, "id"],
        [`${p}_CLIENT_SECRET`, "secret"],
      ]),
    );
    expect(getEnabledSocialProviders(env)).toEqual(["linkedin", "github", "twitter"]);
  });
});

describe("getProviderCredentials", () => {
  it("returns trimmed credentials", () => {
    expect(
      getProviderCredentials("google", { GOOGLE_CLIENT_ID: " id ", GOOGLE_CLIENT_SECRET: "s" }),
    ).toEqual({ clientId: "id", clientSecret: "s" });
  });
});
