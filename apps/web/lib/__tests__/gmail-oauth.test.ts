const mockGetSession = jest.fn();
jest.mock("@ever-hust/auth", () => ({ auth: { api: { getSession: (...a: unknown[]) => mockGetSession(...a) } } }));
jest.mock("next/headers", () => ({ headers: async () => new Headers() }));

import { createHmac } from "node:crypto";
import { GET as oauthStart } from "../../app/api/inbox/oauth/google/start/route";
import { STATE_MAX_AGE_MS, revokeGoogleToken, signState, verifyState } from "../gmail-oauth";

const env = process.env as Record<string, string | undefined>;
const savedSecret = env.BETTER_AUTH_SECRET;

beforeAll(() => {
  env.BETTER_AUTH_SECRET = "state-test-secret";
});
afterAll(() => {
  if (savedSecret === undefined) delete env.BETTER_AUTH_SECRET;
  else env.BETTER_AUTH_SECRET = savedSecret;
});

describe("gmail oauth state", () => {
  it("verifies a fresh state and returns the user id", () => {
    expect(verifyState(signState("user-a"))).toBe("user-a");
  });

  it("still verifies just inside the 10 minute window", () => {
    const t0 = 1_800_000_000_000;
    expect(verifyState(signState("user-a", t0), t0 + STATE_MAX_AGE_MS)).toBe("user-a");
  });

  it("rejects an expired state", () => {
    const t0 = 1_800_000_000_000;
    expect(verifyState(signState("user-a", t0), t0 + STATE_MAX_AGE_MS + 1)).toBeNull();
  });

  it("rejects a state issued far in the future", () => {
    const t0 = 1_800_000_000_000;
    expect(verifyState(signState("user-a", t0 + 60 * 60_000), t0)).toBeNull();
  });

  it("rejects a tampered user id, timestamp, nonce or mac", () => {
    const [userId, issuedAt, nonce, mac] = signState("user-a").split(".") as [string, string, string, string];
    expect(verifyState(["user-b", issuedAt, nonce, mac].join("."))).toBeNull();
    expect(verifyState([userId, String(Number(issuedAt) + 1), nonce, mac].join("."))).toBeNull();
    expect(verifyState([userId, issuedAt, "0".repeat(nonce.length), mac].join("."))).toBeNull();
    expect(verifyState([userId, issuedAt, nonce, "0".repeat(mac.length)].join("."))).toBeNull();
  });

  it("rejects a state signed with another secret", () => {
    const state = signState("user-a");
    env.BETTER_AUTH_SECRET = "other-secret";
    try {
      expect(verifyState(state)).toBeNull();
    } finally {
      env.BETTER_AUTH_SECRET = "state-test-secret";
    }
  });

  it("rejects the old userId.mac format (no timestamp, no nonce)", () => {
    const mac = createHmac("sha256", "state-test-secret").update("user-a").digest("hex");
    expect(verifyState(`user-a.${mac}`)).toBeNull();
  });

  it.each(["", ".", "a.b.c", "....", "user-a.notanumber.nonce.mac"])("rejects malformed state %j", (s) => {
    expect(verifyState(s)).toBeNull();
  });

  it("gives every state a different nonce", () => {
    expect(signState("user-a")).not.toBe(signState("user-a"));
  });

  it("handles user ids that contain dots", () => {
    expect(verifyState(signState("org.user.1"))).toBe("org.user.1");
  });
});

describe("without BETTER_AUTH_SECRET", () => {
  beforeEach(() => {
    delete env.BETTER_AUTH_SECRET;
  });
  afterEach(() => {
    env.BETTER_AUTH_SECRET = "state-test-secret";
  });

  it("refuses to sign a state", () => {
    expect(() => signState("u")).toThrow("BETTER_AUTH_SECRET is not set");
  });

  it("verifies no state, including one signed with the old literal fallback", () => {
    const payload = `u.${Date.now()}.abcd`;
    const mac = createHmac("sha256", "hust-dev-secret").update(payload).digest("hex");
    expect(verifyState(`${payload}.${mac}`)).toBeNull();
    expect(verifyState("anything")).toBeNull();
  });

  it("answers 503 from the OAuth start route instead of throwing", async () => {
    const saved = { id: env.GMAIL_INBOX_CLIENT_ID, secret: env.GMAIL_INBOX_CLIENT_SECRET };
    env.GMAIL_INBOX_CLIENT_ID = "client-id";
    env.GMAIL_INBOX_CLIENT_SECRET = "client-secret";
    mockGetSession.mockResolvedValue({ user: { id: "start-user", isAnonymous: false } });
    try {
      const res = await oauthStart();
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ error: "Gmail one-click connect isn't available right now." });
    } finally {
      if (saved.id === undefined) delete env.GMAIL_INBOX_CLIENT_ID;
      else env.GMAIL_INBOX_CLIENT_ID = saved.id;
      if (saved.secret === undefined) delete env.GMAIL_INBOX_CLIENT_SECRET;
      else env.GMAIL_INBOX_CLIENT_SECRET = saved.secret;
    }
  });
});

describe("revokeGoogleToken", () => {
  const realFetch = global.fetch;
  const log = jest.spyOn(console, "warn").mockImplementation(() => undefined);
  afterAll(() => {
    global.fetch = realFetch;
    log.mockRestore();
  });

  it("posts the token in the form body, never the URL, and answers true on 200", async () => {
    const fetchMock = jest.fn(async () => new Response(null, { status: 200 }));
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(revokeGoogleToken("secret-refresh")).resolves.toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://oauth2.googleapis.com/revoke");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "Content-Type": "application/x-www-form-urlencoded" });
    expect(String(init.body)).toBe("token=secret-refresh");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("answers false on a 400 and never logs the token", async () => {
    global.fetch = jest.fn(async () => new Response(null, { status: 400 })) as unknown as typeof fetch;
    await expect(revokeGoogleToken("secret-refresh")).resolves.toBe(false);
    expect(log.mock.calls.flat().map(String).join(" ")).not.toContain("secret-refresh");
  });

  it("answers false when fetch rejects", async () => {
    global.fetch = jest.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    await expect(revokeGoogleToken("secret-refresh")).resolves.toBe(false);
  });
});
