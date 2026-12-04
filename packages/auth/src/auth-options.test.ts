/** Options index.ts derives from the environment, checked on a real better-auth instance. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { loadAuth } from "./load-auth.testutil";
import { getIP } from "better-auth/api";

describe("Pocket ID (POCKET_ID_*)", () => {
  // better-auth runs in Node's realm with its own fetch, so discovery is served by a real listener.
  let server: Server;
  let issuer = "";
  beforeAll(async () => {
    server = createServer((req, res) => {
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

  it("with the settings unset nothing about Pocket ID is registered", async () => {
    const auth = loadAuth({ POCKET_ID_ISSUER: undefined, POCKET_ID_CLIENT_ID: undefined, POCKET_ID_CLIENT_SECRET: undefined });
    const ctx = await auth.$context;
    expect(ctx.socialProviders.map((p) => p.id)).not.toContain("pocket-id");
    expect(ctx.trustedProviders).toEqual(["linkedin", "github", "google", "facebook", "twitter"]);
    expect((auth.options.plugins ?? []).map((p) => p.id)).toEqual(["anonymous"]);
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
