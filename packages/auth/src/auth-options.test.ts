/** Options index.ts derives from the environment, checked on a real better-auth instance. */
import { createSign, generateKeyPairSync } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { getIpAddressOptions, resolveClientIp } from "./client-ip";
import { loadAuth } from "./load-auth.testutil";
import { isPocketIdCallback } from "./providers";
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
  // When set, the code exchange answers without an ID token and better-auth reads the userinfo endpoint.
  let omitIdToken = false;
  const idTokenFor = (claims: Record<string, unknown>) => {
    const now = Math.floor(Date.now() / 1000);
    return signIdToken({ iss: issuer, aud: "pocket-client", sub: "pid-1", email: "pid@example.com", name: "Pid", iat: now, exp: now + 300, ...claims });
  };
  beforeAll(async () => {
    server = createServer((req, res) => {
      const json = (body: object) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (req.url === "/.well-known/jwks.json") return void json({ keys: [jwk] });
      if (req.url === "/api/oidc/userinfo") return void json({ sub: "pid-1", email: "pid@example.com", name: "Pid" });
      if (req.url === "/api/oidc/token") {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        // Like many providers, a refresh answers without an ID token, so better-auth keeps the stored one.
        req.on("end", () =>
          json({
            access_token: "at",
            refresh_token: "rt",
            token_type: "Bearer",
            expires_in: 3600,
            ...(body.includes("grant_type=refresh_token") || omitIdToken ? {} : { id_token: idTokenFor({ nonce, ...idTokenClaims }) }),
          }),
        );
        return;
      }
      if (req.url !== "/.well-known/openid-configuration") return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/api/oidc/token`,
          jwks_uri: `${issuer}/.well-known/jwks.json`,
          userinfo_endpoint: `${issuer}/api/oidc/userinfo`,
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

    it("a callback without an ID token does not reapply the expired stored token's groups", async () => {
      const auth = loadAuth(roleEnv());
      expect((await pocketIdSignIn(auth, { groups: [] })).status).toBe(302);
      const user = await userByEmail(auth);
      const ctx = await auth.$context;
      const [account] = await ctx.internalAdapter.findAccounts(user!.id);
      const past = Math.floor(Date.now() / 1000) - 3600;
      await ctx.internalAdapter.updateAccount(account!.id, {
        idToken: idTokenFor({ groups: ["assay_admins"], iat: past - 300, exp: past }),
      });
      omitIdToken = true;
      try {
        expect((await pocketIdSignIn(auth, {})).status).toBe(302);
      } finally {
        omitIdToken = false;
      }
      expect((await userByEmail(auth))?.role).toBe("user");
      expect(warn).toHaveBeenCalledWith("[auth] Pocket ID sign-in kept an expired ID token; role unchanged");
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

  describe("session cap (POCKET_ID_SESSION_MAX_HOURS) and the role outside Pocket ID", () => {
    beforeEach(() => {
      jest.spyOn(console, "warn").mockImplementation(() => {});
      jest.spyOn(console, "info").mockImplementation(() => {});
    });
    afterEach(() => jest.restoreAllMocks());

    const HOUR = 3600_000;
    const DAY = 24 * HOUR;
    const cappedEnv = () => ({ ...roleEnv(), POCKET_ID_SESSION_MAX_HOURS: "2", AUTH_EMAIL_PASSWORD_ENABLED: undefined, AUTH_GUEST_ENABLED: undefined });
    const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const call = (auth: ReturnType<typeof loadAuth>, path: string, cookie: string, body?: object) =>
      auth.handler(
        new Request(`http://localhost:8443/api/auth${path}`, {
          method: body ? "POST" : "GET",
          headers: { "content-type": "application/json", origin: "http://localhost:8443", cookie },
          ...(body && { body: JSON.stringify(body) }),
        }),
      );
    const sessionsOf = async (auth: ReturnType<typeof loadAuth>, userId: string) =>
      (await auth.$context).internalAdapter.listSessions(userId);
    /** Gives the Pocket ID user a password too, as a second sign-in method. */
    const addPassword = async (auth: ReturnType<typeof loadAuth>, userId: string) => {
      const ctx = await auth.$context;
      await ctx.internalAdapter.linkAccount({
        userId,
        providerId: "credential",
        accountId: userId,
        password: await ctx.password.hash("password-123"),
      });
    };
    const passwordSignIn = (auth: ReturnType<typeof loadAuth>) =>
      call(auth, "/sign-in/email", "", { email: "pid@example.com", password: "password-123" });

    it("a Pocket ID session ends the cap after sign-in, and a refresh does not extend it", async () => {
      const auth = loadAuth(cappedEnv());
      const res = await pocketIdSignIn(auth, { groups: ["assay_admins"] });
      const user = (await userByEmail(auth))!;
      const [created] = await sessionsOf(auth, user.id);
      expect(created!.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 2 * HOUR);
      const refreshed = await call(auth, "/get-session?disableCookieCache=true", cookiesOf(res));
      const { session } = (await refreshed.json()) as { session: { expiresAt: string; createdAt: string } };
      expect(new Date(session.expiresAt).getTime()).toBeLessThanOrEqual(new Date(session.createdAt).getTime() + 2 * HOUR);
      const [stored] = await sessionsOf(auth, user.id);
      expect(stored!.expiresAt.getTime()).toBeLessThanOrEqual(stored!.createdAt.getTime() + 2 * HOUR);
    });

    it("a guest session keeps 7 days", async () => {
      const auth = loadAuth(cappedEnv());
      const res = await call(auth, "/sign-in/anonymous", "", {});
      const { user } = (await res.json()) as { user: { id: string } };
      const [session] = await sessionsOf(auth, user.id);
      expect(session!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * DAY);
    });

    it("with the role groups unset a Pocket ID session keeps 7 days", async () => {
      const auth = loadAuth({ ...pocketIdEnv(), POCKET_ID_ADMIN_GROUPS: undefined, POCKET_ID_RECRUITER_GROUPS: undefined, POCKET_ID_SESSION_MAX_HOURS: "2" });
      await pocketIdSignIn(auth, { groups: ["assay_admins"] });
      const [session] = await sessionsOf(auth, (await userByEmail(auth))!.id);
      expect(session!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * DAY);
    });

    it("a password sign-in drops the Pocket ID role to user, and the next Pocket ID sign-in restores it", async () => {
      const auth = loadAuth(cappedEnv());
      await pocketIdSignIn(auth, { groups: ["assay_admins"] });
      const user = (await userByEmail(auth))!;
      await addPassword(auth, user.id);
      expect((await passwordSignIn(auth)).status).toBe(200);
      expect((await userByEmail(auth))?.role).toBe("user");
      const sessions = await sessionsOf(auth, user.id);
      expect(Math.max(...sessions.map((s) => s.expiresAt.getTime()))).toBeLessThanOrEqual(Date.now() + 2 * HOUR);
      await pocketIdSignIn(auth, { groups: ["assay_admins"] });
      expect((await userByEmail(auth))?.role).toBe("admin");
    });

    it("refreshing the Pocket ID token on a password session does not bring the role back", async () => {
      const auth = loadAuth(cappedEnv());
      await pocketIdSignIn(auth, { groups: ["assay_admins"] });
      const user = (await userByEmail(auth))!;
      await addPassword(auth, user.id);
      const res = await passwordSignIn(auth);
      const accounts = await (await auth.$context).internalAdapter.findAccounts(user.id);
      const pocketId = accounts.find((a) => a.providerId === "pocket-id")!;
      // The refresh answers without an ID token, so better-auth rewrites the account with the stored one.
      expect((await call(auth, "/refresh-token", cookiesOf(res), { accountId: pocketId.id })).status).toBe(200);
      expect((await userByEmail(auth))?.role).toBe("user");
    });

    it("unlinking Pocket ID drops the role to user", async () => {
      const auth = loadAuth(cappedEnv());
      const res = await pocketIdSignIn(auth, { groups: ["assay_admins"] });
      const user = (await userByEmail(auth))!;
      await addPassword(auth, user.id);
      const accounts = await (await auth.$context).internalAdapter.findAccounts(user.id);
      const pocketId = accounts.find((a) => a.providerId === "pocket-id")!;
      expect((await call(auth, "/unlink-account", cookiesOf(res), { accountId: pocketId.id })).status).toBe(200);
      expect((await userByEmail(auth))?.role).toBe("user");
    });

    it("a replayed Pocket ID ID token gives a capped session with role user", async () => {
      const auth = loadAuth(cappedEnv());
      await pocketIdSignIn(auth, { groups: ["assay_admins"] });
      const token = idTokenFor({ nonce: "n1", groups: ["assay_admins"] });
      const res = await call(auth, "/sign-in/social", "", { provider: "pocket-id", idToken: { token, nonce: "n1" } });
      expect(res.status).toBe(200);
      const user = (await userByEmail(auth))!;
      expect(user.role).toBe("user");
      const sessions = await sessionsOf(auth, user.id);
      expect(Math.max(...sessions.map((s) => s.expiresAt.getTime()))).toBeLessThanOrEqual(Date.now() + 2 * HOUR);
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

describe("isPocketIdCallback", () => {
  it.each([
    [{ path: "/callback/:id", params: { id: "pocket-id" } }, true],
    // Every OAuth callback shares the path.
    [{ path: "/callback/:id", params: { id: "github" } }, false],
    [{ path: "/sign-in/email" }, false],
    [null, false],
  ])("%j -> %s", (ctx, expected) => {
    expect(isPocketIdCallback(ctx)).toBe(expected);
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

describe("client address (CLIENT_IP_TRUSTED_PROXIES)", () => {
  const env = { CLIENT_IP_HEADER: undefined, CLIENT_IP_TRUSTED_PROXIES: "10.42.0.0/16, 2001:db8:42::/48" };
  const request = (headers: Record<string, string>) =>
    new Request("http://localhost:8443/api/auth/sign-in/email", { headers });

  // The same chains apps/web/lib/__tests__/client-ip.test.ts sends to clientIp. null is no address:
  // getIP then falls back to 127.0.0.1 under NODE_ENV=test, and clientIp answers "unknown".
  const cases: [string, Record<string, string>, string | null][] = [
    ["LAN client", { "x-forwarded-for": "client-sent, 192.168.1.5" }, "192.168.1.5"],
    ["public client", { "x-forwarded-for": "forged, 203.0.113.9, 10.42.3.4" }, "203.0.113.9"],
    ["IPv6 client", { "x-forwarded-for": "2001:db8:1:2::9, 10.42.3.4" }, "2001:0db8:0001:0002:0000:0000:0000:0000"],
    ["IPv4-mapped client", { "x-forwarded-for": "::ffff:203.0.113.9, 10.42.3.4" }, "203.0.113.9"],
    ["IPv6 proxy", { "x-forwarded-for": "203.0.113.9, 2001:db8:42::7" }, "203.0.113.9"],
    ["all trusted", { "x-forwarded-for": "10.42.1.1, 10.42.3.4" }, null],
    ["garbage on the walk", { "x-forwarded-for": "203.0.113.9, garbage, 10.42.3.4" }, null],
    ["port on the walk", { "x-forwarded-for": "203.0.113.9:443, 10.42.3.4" }, null],
    ["no X-Forwarded-For", {}, null],
    ["forged cf-connecting-ip", { "cf-connecting-ip": "6.6.6.6", "x-forwarded-for": "192.168.1.5" }, "192.168.1.5"],
  ];

  it.each(cases)("better-auth and the shared resolver agree (%s)", (_case, headers, expected) => {
    const auth = loadAuth(env);
    expect(getIP(request(headers), auth.options)).toBe(expected ?? "127.0.0.1");
    expect(resolveClientIp(request(headers).headers, getIpAddressOptions({ ...env })!)).toBe(expected);
  });

  it("reads CLIENT_IP_HEADER first when both are set, then walks X-Forwarded-For", () => {
    const both = { ...env, CLIENT_IP_HEADER: "cf-connecting-ip" };
    const auth = loadAuth(both);
    const options = getIpAddressOptions(both)!;
    const xff = { "x-forwarded-for": "198.51.100.1, 10.42.3.4" };
    for (const [headers, expected] of [
      [{ ...xff, "cf-connecting-ip": "203.0.113.7" }, "203.0.113.7"],
      [xff, "198.51.100.1"],
      [{ ...xff, "cf-connecting-ip": "10.42.9.9" }, "198.51.100.1"],
    ] as const) {
      expect(getIP(request(headers), auth.options)).toBe(expected);
      expect(resolveClientIp(request(headers).headers, options)).toBe(expected);
    }
  });
});
