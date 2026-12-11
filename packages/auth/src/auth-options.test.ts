/** Options index.ts derives from the environment, checked on a real better-auth instance. */
import { createSign, generateKeyPairSync } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { loadAuth } from "./load-auth.testutil";
import { getIP } from "better-auth/api";

describe("Pocket ID (POCKET_ID_*)", () => {
  // better-auth runs in Node's realm with its own fetch, so discovery is served by a real listener.
  let server: Server;
  let issuer = "";
  // jose is ESM-only and undeclared, so the ID token is signed with node:crypto.
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
  const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const signIdToken = (claims: object) => {
    const input = `${b64({ alg: "RS256", typ: "JWT", kid: "k1" })}.${b64(claims)}`;
    return `${input}.${createSign("RSA-SHA256").update(input).sign(privateKey, "base64url")}`;
  };
  // The token endpoint answers with an ID token for these claims (set per sign-in) and the authorize URL's nonce.
  let idTokenClaims: Record<string, unknown> = {};
  let nonce = "";
  const idTokenFor = (claims: Record<string, unknown>) => {
    const now = Math.floor(Date.now() / 1000);
    return signIdToken({ iss: issuer, aud: "pocket-client", sub: "pid-1", email: "pid@example.com", name: "Pid", iat: now, exp: now + 300, ...claims });
  };
  beforeAll(async () => {
    server = createServer((req, res) => {
      const json = (body: object) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (req.url === "/.well-known/jwks.json") return void json({ keys: [jwk] });
      if (req.url === "/api/oidc/token") {
        return void json({ access_token: "at", token_type: "Bearer", expires_in: 3600, id_token: idTokenFor({ nonce, ...idTokenClaims }) });
      }
      if (req.url !== "/.well-known/openid-configuration") return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/api/oidc/token`,
          jwks_uri: `${issuer}/.well-known/jwks.json`,
          id_token_signing_alg_values_supported: ["RS256"],
          end_session_endpoint: `${issuer}/api/oidc/end-session`,
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const pocketIdEnv = () => ({
    POCKET_ID_ISSUER: `${issuer}/`,
    POCKET_ID_CLIENT_ID: "pocket-client",
    POCKET_ID_CLIENT_SECRET: "pocket-secret",
  });
  const pocketIdProvider = async (auth: ReturnType<typeof loadAuth>) =>
    (await auth.$context).socialProviders.find((p) => p.id === "pocket-id");

  it("sign-in/social returns an authorize URL with PKCE (S256), a nonce and the openid scope", async () => {
    const auth = loadAuth(pocketIdEnv());
    const res = await auth.handler(
      new Request("http://localhost:8443/api/auth/sign-in/social", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:8443" },
        body: JSON.stringify({ provider: "pocket-id", disableRedirect: true }),
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { url: string; redirect: boolean };
    expect(body.redirect).toBe(false);
    const url = new URL(body.url);
    expect(`${url.origin}${url.pathname}`).toBe(`${issuer}/authorize`);
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:8443/api/auth/callback/pocket-id");
    expect(url.searchParams.get("client_id")).toBe("pocket-client");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
    expect(url.searchParams.get("nonce")).toMatch(/\S{16,}/);
    expect(url.searchParams.get("scope")?.split(" ")).toEqual(
      expect.arrayContaining(["openid", "profile", "email"]),
    );
  });

  it("is still offered with email and password and guests both off", async () => {
    const auth = loadAuth({ ...pocketIdEnv(), AUTH_EMAIL_PASSWORD_ENABLED: "false", AUTH_GUEST_ENABLED: "false" });
    const res = await auth.handler(
      new Request("http://localhost:8443/api/auth/sign-in/social", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:8443" },
        body: JSON.stringify({ provider: "pocket-id", disableRedirect: true }),
      }),
    );
    expect(res.status).toBe(200);
    const url = new URL(((await res.json()) as { url: string }).url);
    expect(url.searchParams.get("client_id")).toBe("pocket-client");
  });

  it("sign-out leaves the Pocket ID session alone (no end-session URL)", async () => {
    const provider = await pocketIdProvider(loadAuth(pocketIdEnv()));
    expect(provider).toBeDefined();
    expect(await provider!.createEndSessionURL!({ idToken: "id-token" })).toBeNull();
  });

  it("a Pocket ID user is email-verified whatever the ID token's email_verified says", async () => {
    const provider = await pocketIdProvider(loadAuth(pocketIdEnv()));
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const idToken = `${part({ alg: "RS256" })}.${part({ sub: "u1", email: "a@example.com", email_verified: false })}.sig`;
    const info = await provider!.getUserInfoFromIdToken!(idToken);
    expect(info?.user).toMatchObject({ email: "a@example.com", emailVerified: true });
  });

  it("pocket-id is a trusted provider, so an existing account with the same email links", async () => {
    const ctx = await loadAuth(pocketIdEnv()).$context;
    expect(ctx.trustedProviders).toContain("pocket-id");
  });

  const roleEnv = () => ({ ...pocketIdEnv(), POCKET_ID_ADMIN_GROUPS: "assay_admins", POCKET_ID_RECRUITER_GROUPS: "assay_recruiters" });
  const startSignIn = async (auth: ReturnType<typeof loadAuth>) => {
    const res = await auth.handler(
      new Request("http://localhost:8443/api/auth/sign-in/social", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:8443" },
        body: JSON.stringify({ provider: "pocket-id", disableRedirect: true }),
      }),
    );
    const url = new URL(((await res.json()) as { url: string }).url);
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    return { url, cookie };
  };
  /** A full Pocket ID sign-in whose ID token carries these extra claims. Returns the callback response. */
  const pocketIdSignIn = async (auth: ReturnType<typeof loadAuth>, claims: Record<string, unknown>) => {
    const { url, cookie } = await startSignIn(auth);
    nonce = url.searchParams.get("nonce")!;
    idTokenClaims = claims;
    return auth.handler(
      new Request(`http://localhost:8443/api/auth/callback/pocket-id?code=c&state=${url.searchParams.get("state")}`, {
        headers: { cookie },
      }),
    );
  };
  const userByEmail = async (auth: ReturnType<typeof loadAuth>, email = "pid@example.com") =>
    (await (await auth.$context).internalAdapter.findUserByEmail(email))?.user as { id: string; role?: string } | undefined;

  describe("role from groups (POCKET_ID_ADMIN_GROUPS, POCKET_ID_RECRUITER_GROUPS)", () => {
    let warn: jest.SpyInstance;
    beforeEach(() => {
      warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      jest.spyOn(console, "info").mockImplementation(() => {});
    });
    afterEach(() => jest.restoreAllMocks());

    it("asks for the groups scope only when role groups are set", async () => {
      const scopes = async (env: Record<string, string | undefined>) =>
        (await startSignIn(loadAuth(env))).url.searchParams.get("scope")?.split(" ");
      expect(await scopes({ ...pocketIdEnv(), POCKET_ID_ADMIN_GROUPS: undefined, POCKET_ID_RECRUITER_GROUPS: undefined })).toEqual(["openid", "profile", "email"]);
      expect(await scopes(roleEnv())).toContain("groups");
    });

    it("sets the role from the groups claim at every sign-in and leaves it when the claim is absent", async () => {
      const auth = loadAuth(roleEnv());
      const roleAfter = async (claims: Record<string, unknown>) => {
        const res = await pocketIdSignIn(auth, claims);
        expect(res.status).toBe(302);
        expect(res.headers.get("location")).not.toMatch(/error/);
        return (await userByEmail(auth))?.role;
      };
      expect(await roleAfter({ groups: ["assay_admins"] })).toBe("admin");
      expect(await roleAfter({ groups: ["assay_recruiters"] })).toBe("recruiter");
      expect(await roleAfter({})).toBe("recruiter");
      expect(warn).toHaveBeenCalledWith("[auth] Pocket ID sign-in without a groups claim; role unchanged");
      expect(warn.mock.calls.flat().join(" ")).not.toContain("pid@example.com");
      expect(await roleAfter({ groups: [] })).toBe("user");
    });

    it("writes no role with the role groups unset", async () => {
      const auth = loadAuth({ ...pocketIdEnv(), POCKET_ID_ADMIN_GROUPS: undefined, POCKET_ID_RECRUITER_GROUPS: undefined });
      expect((await pocketIdSignIn(auth, { groups: ["assay_admins"] })).status).toBe(302);
      const user = await userByEmail(auth);
      expect(user).toBeDefined();
      // The memory adapter has no column default; Postgres applies 'user'.
      expect(user!.role).toBeUndefined();
    });

    it("refuses role in a sign-up or update-user body", async () => {
      const auth = loadAuth({ ...roleEnv(), AUTH_EMAIL_PASSWORD_ENABLED: undefined, AUTH_GUEST_ENABLED: undefined });
      const post = (path: string, body: object, cookie = "") =>
        auth.handler(
          new Request(`http://localhost:8443/api/auth${path}`, {
            method: "POST",
            headers: { "content-type": "application/json", origin: "http://localhost:8443", cookie },
            body: JSON.stringify(body),
          }),
        );
      const signUp = await post("/sign-up/email", { email: "pw@example.com", password: "password-123", name: "Pw", role: "admin" });
      expect(signUp.status).toBe(400);
      expect(await signUp.json()).toMatchObject({ code: "FIELD_NOT_ALLOWED" });
      const guest = await post("/sign-in/anonymous", {});
      const cookie = guest.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const { user } = (await guest.json()) as { user: { id: string } };
      const res = await post("/update-user", { role: "admin" }, cookie);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "FIELD_NOT_ALLOWED" });
      expect(((await (await auth.$context).internalAdapter.findUserById(user.id)) as { role?: string }).role).toBeUndefined();
    });
  });

  it("with the settings unset nothing about Pocket ID is registered", async () => {
    const auth = loadAuth({ POCKET_ID_ISSUER: undefined, POCKET_ID_CLIENT_ID: undefined, POCKET_ID_CLIENT_SECRET: undefined });
    const ctx = await auth.$context;
    expect(ctx.socialProviders.map((p) => p.id)).not.toContain("pocket-id");
    expect(ctx.trustedProviders).toEqual(["linkedin", "github", "google", "facebook", "twitter"]);
    expect((auth.options.plugins ?? []).map((p) => p.id)).toEqual(["anonymous"]);
  });
});

describe("sign-in switches (AUTH_EMAIL_PASSWORD_ENABLED, AUTH_GUEST_ENABLED)", () => {
  const post = (auth: ReturnType<typeof loadAuth>, path: string, body: object = {}) =>
    auth.handler(
      new Request(`http://localhost:8443/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:8443" },
        body: JSON.stringify(body),
      }),
    );
  const signUp = { email: "new@example.com", password: "password-123", name: "New" };
  const passwordPaths = ["/request-password-reset", "/reset-password", "/change-password"];

  describe("with AUTH_EMAIL_PASSWORD_ENABLED=false", () => {
    const auth = () => loadAuth({ AUTH_EMAIL_PASSWORD_ENABLED: "false", AUTH_GUEST_ENABLED: undefined });

    it("refuses email sign-up and sign-in", async () => {
      const a = auth();
      const up = await post(a, "/sign-up/email", signUp);
      expect(up.status).toBe(400);
      expect(await up.json()).toMatchObject({ code: "EMAIL_PASSWORD_SIGN_UP_DISABLED" });
      const inRes = await post(a, "/sign-in/email", { email: signUp.email, password: signUp.password });
      expect(inRes.status).toBe(400);
      expect(await inRes.json()).toMatchObject({ code: "EMAIL_PASSWORD_DISABLED" });
    });

    it.each(passwordPaths)("answers 404 on %s", async (path) => {
      expect((await post(auth(), path, { email: signUp.email })).status).toBe(404);
    });

    it("still starts a guest session", async () => {
      expect((await post(auth(), "/sign-in/anonymous")).status).toBe(200);
    });
  });

  describe("with AUTH_GUEST_ENABLED=false", () => {
    const auth = () => loadAuth({ AUTH_GUEST_ENABLED: "false", AUTH_EMAIL_PASSWORD_ENABLED: undefined });

    it("answers 404 on the guest sign-in path", async () => {
      expect((await post(auth(), "/sign-in/anonymous")).status).toBe(404);
    });

    it("keeps the anonymous plugin, which adds isAnonymous to the session user", () => {
      expect((auth().options.plugins ?? []).map((p) => p.id)).toContain("anonymous");
    });

    it("still signs up by email", async () => {
      expect((await post(auth(), "/sign-up/email", signUp)).status).toBe(200);
    });
  });

  describe("with both unset", () => {
    const auth = () => loadAuth({ AUTH_EMAIL_PASSWORD_ENABLED: undefined, AUTH_GUEST_ENABLED: undefined });

    it("does not refuse email sign-up as disabled", async () => {
      const res = await post(auth(), "/sign-up/email", signUp);
      expect(await res.json()).not.toMatchObject({ code: "EMAIL_PASSWORD_SIGN_UP_DISABLED" });
    });

    it.each([...passwordPaths, "/sign-in/anonymous"])("does not disable %s", async (path) => {
      expect((await post(auth(), path, { email: signUp.email })).status).not.toBe(404);
    });
  });
});

describe("client address (CLIENT_IP_HEADER)", () => {
  const forged = () =>
    new Request("http://localhost:8443/api/auth/sign-in/email", {
      headers: { "x-forwarded-for": "6.6.6.6, 7.7.7.7", "cf-connecting-ip": "203.0.113.7" },
    });

  it("better-auth reads the trusted header when the setting is present", () => {
    const auth = loadAuth({ CLIENT_IP_HEADER: "cf-connecting-ip" });
    expect(getIP(forged(), auth.options)).toBe("203.0.113.7");
  });

  it("better-auth keeps its default when the setting is unset", () => {
    const auth = loadAuth({ CLIENT_IP_HEADER: undefined });
    // A multi-entry X-Forwarded-For is not trusted; 127.0.0.1 is getIP's fallback under NODE_ENV=test.
    expect(getIP(forged(), auth.options)).toBe("127.0.0.1");
  });
});
