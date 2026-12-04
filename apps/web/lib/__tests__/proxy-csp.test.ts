import { NextRequest } from "next/server";
import { proxy } from "../../proxy";

// The directive as proxy.ts sends it outside production, before a self-hosted Supabase was allowed.
const DEFAULT_CONNECT_SRC =
  "connect-src 'self' https://api.stripe.com https://*.supabase.co wss://*.supabase.co https://va.vercel-scripts.com https://maps.googleapis.com ws://localhost:* http://localhost:*";

function connectSrc(): string | undefined {
  const csp = proxy(new NextRequest("http://localhost/login")).headers.get("Content-Security-Policy") ?? "";
  return csp.split("; ").find((d) => d.startsWith("connect-src "));
}

describe("proxy Content-Security-Policy connect-src", () => {
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  });

  it("is unchanged when no Supabase URL is set", () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    expect(connectSrc()).toBe(DEFAULT_CONNECT_SRC);
  });

  it("adds a self-hosted Supabase origin read at run time", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://sb.example.com";
    expect(connectSrc()?.split(" ")).toEqual(
      expect.arrayContaining(["https://sb.example.com", "wss://sb.example.com", "https://*.supabase.co", "wss://*.supabase.co"])
    );
  });
});
