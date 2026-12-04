/** GET /api/auth-providers tells the screens which sign-in methods this deployment offers. */
import { GET } from "../../app/api/auth-providers/route";

const SETTINGS = ["AUTH_EMAIL_PASSWORD_ENABLED", "AUTH_GUEST_ENABLED"] as const;
const saved = Object.fromEntries(SETTINGS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of SETTINGS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

async function body(env: Partial<Record<(typeof SETTINGS)[number], string>>) {
  for (const k of SETTINGS) {
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  const res = GET();
  expect(res.headers.get("cache-control")).toBe("no-store");
  return (await res.json()) as { providers: string[]; emailPassword: boolean; guest: boolean };
}

describe("GET /api/auth-providers", () => {
  it("reports email and password and guests on when both settings are unset", async () => {
    expect(await body({})).toMatchObject({ providers: expect.any(Array), emailPassword: true, guest: true });
  });

  it("reports each off when its setting is false", async () => {
    expect(await body({ AUTH_EMAIL_PASSWORD_ENABLED: "false" })).toMatchObject({ emailPassword: false, guest: true });
    expect(await body({ AUTH_GUEST_ENABLED: " FALSE " })).toMatchObject({ emailPassword: true, guest: false });
  });

  it("reports each on for any other value", async () => {
    expect(await body({ AUTH_EMAIL_PASSWORD_ENABLED: "0", AUTH_GUEST_ENABLED: "no" })).toMatchObject({
      emailPassword: true,
      guest: true,
    });
  });
});
