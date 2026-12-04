/** Options index.ts derives from the environment, checked on a real better-auth instance. */
import { loadAuth } from "./load-auth.testutil";
import { getIP } from "better-auth/api";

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
