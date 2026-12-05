import { NextRequest } from "next/server";
import { proxy } from "../../proxy";

// The directive as proxy.ts sends it outside production, before a self-hosted Supabase was allowed.
const DEFAULT_CONNECT_SRC =
  "connect-src 'self' https://api.stripe.com https://*.supabase.co wss://*.supabase.co https://va.vercel-scripts.com https://*.googleapis.com https://*.gstatic.com https://*.google.com data: blob: ws://localhost:* http://localhost:*";

function directive(name: string): string | undefined {
  const csp = proxy(new NextRequest("http://localhost/login")).headers.get("Content-Security-Policy") ?? "";
  return csp.split("; ").find((d) => d.startsWith(`${name} `));
}

const connectSrc = () => directive("connect-src");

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

// Google's Maps JavaScript CSP guide: the API loads code and data from several Google hosts, and a
// vector map (with a Map ID) runs its renderer in a worker started from a blob: URL.
describe("proxy Content-Security-Policy for Google Maps", () => {
  const sources = (name: string) => directive(name)?.split(" ") ?? [];

  it("lets the Maps API start its blob: workers and keeps the service worker", () => {
    expect(sources("worker-src")).toEqual(["worker-src", "'self'", "blob:"]);
  });

  it("allows the Google hosts the Maps API loads scripts, data and frames from", () => {
    const google = ["https://*.googleapis.com", "https://*.gstatic.com", "https://*.google.com"];
    expect(sources("script-src")).toEqual(expect.arrayContaining([...google, "https://*.ggpht.com", "https://*.googleusercontent.com", "blob:"]));
    expect(sources("connect-src")).toEqual(expect.arrayContaining([...google, "data:", "blob:"]));
    expect(sources("frame-src")).toEqual(expect.arrayContaining(["https://*.google.com"]));
    expect(sources("img-src")).toEqual(expect.arrayContaining(["https:", "data:"]));
  });
});
