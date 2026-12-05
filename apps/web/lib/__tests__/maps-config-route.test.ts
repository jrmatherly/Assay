/** GET /api/config/maps hands the browser the Maps key and Map ID from the runtime env, not the build. */
import { GET } from "../../app/api/config/maps/route";

const SETTINGS = ["GOOGLE_MAPS_BROWSER_KEY", "GOOGLE_MAPS_MAP_ID"] as const;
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
  return (await res.json()) as { apiKey: string | null; mapId: string | null };
}

describe("GET /api/config/maps", () => {
  it("returns the key and Map ID set at runtime", async () => {
    expect(await body({ GOOGLE_MAPS_BROWSER_KEY: "browser-key", GOOGLE_MAPS_MAP_ID: "map-123" })).toEqual({
      apiKey: "browser-key",
      mapId: "map-123",
    });
  });

  it("returns nulls when they are unset or blank, so the map shows its notice", async () => {
    expect(await body({})).toEqual({ apiKey: null, mapId: null });
    expect(await body({ GOOGLE_MAPS_BROWSER_KEY: "  ", GOOGLE_MAPS_MAP_ID: "" })).toEqual({ apiKey: null, mapId: null });
  });

  it("never returns the server geocoding key", async () => {
    process.env.GOOGLE_MAPS_SERVER_KEY = "server-secret";
    try {
      expect(JSON.stringify(await body({}))).not.toContain("server-secret");
    } finally {
      delete process.env.GOOGLE_MAPS_SERVER_KEY;
    }
  });
});
