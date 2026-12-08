import { describe, it, expect, jest, afterEach } from "@jest/globals";
import * as fs from "node:fs";
import * as path from "node:path";
import { GeocodeMemo, geocodeAddress, locationKey, RunGeocoder, type GeocodeFn } from "./geocoder";
import { gazetteerGeocoder } from "./gazetteer";

const silent = { warn: () => {} };

const ok = (address: string) => ({
  status: "ok" as const,
  coords: { latitude: `lat:${address}`, longitude: `lng:${address}` },
});

describe("locationKey / geocodeAddress", () => {
  it("normalises case and whitespace, and is null for an empty location", () => {
    expect(locationKey({ city: " Austin ", state: "TX", country: "usa" })).toBe("austin|tx|usa");
    expect(locationKey({ city: "AUSTIN", state: " tx", country: "USA " })).toBe("austin|tx|usa");
    expect(locationKey({ city: null, state: "", country: undefined })).toBeNull();
    expect(locationKey({ country: "Germany" })).toBe("||germany");
  });

  it("builds the address with every slot, empty ones kept, so a value keeps its field", () => {
    expect(geocodeAddress({ city: "Austin", state: "TX", country: "USA" })).toBe("Austin, TX, USA");
    expect(geocodeAddress({ city: " Richmond ", state: null, country: "CA" })).toBe("Richmond, , CA");
    expect(geocodeAddress({ city: "Wilmington", state: "DE" })).toBe("Wilmington, DE, ");
    expect(geocodeAddress({ country: "Germany" })).toBe(", , Germany");
    expect(geocodeAddress({ city: " ", state: null })).toBe("");
  });
});

describe("RunGeocoder", () => {
  it("looks each key up once per run and counts every other row as reused", async () => {
    const geocode = jest.fn<GeocodeFn>(async (a) => ok(a));
    const g = new RunGeocoder({ geocode, maxCalls: 10, logger: silent });

    const first = await g.resolve([
      { key: "berlin||de", parts: { city: "Berlin", country: "DE" } },
      { key: "paris||fr", parts: { city: "Paris", country: "FR" } },
      { key: "paris||fr", parts: { city: "Paris", country: "FR" } },
    ]);
    expect(first.get("berlin||de")).toEqual(ok("Berlin, , DE").coords);
    expect(first.get("paris||fr")).toEqual(ok("Paris, , FR").coords);
    expect(geocode).toHaveBeenCalledTimes(2);
    expect(g.calls).toBe(2);
    expect(g.reused).toBe(1); // the second paris row

    // Second batch: memoised, no lookup.
    await g.resolve([{ key: "paris||fr", parts: { city: "Paris", country: "FR" } }]);
    expect(geocode).toHaveBeenCalledTimes(2);
    expect(g.reused).toBe(2);
  });

  it("stops for the rest of the run after a quota answer", async () => {
    const geocode = jest.fn<GeocodeFn>(async () => ({ status: "quota" as const }));
    const warn = jest.fn();
    const g = new RunGeocoder({ geocode, maxCalls: 10, logger: { warn } });
    const out = await g.resolve([
      { key: "a", parts: { city: "A" } },
      { key: "b", parts: { city: "B" } },
    ]);
    await g.resolve([{ key: "c", parts: { city: "C" } }]);
    expect(geocode).toHaveBeenCalledTimes(1);
    expect(g.stoppedReason).toBe("quota");
    expect(out.get("a")).toBeNull();
    expect(out.get("b")).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("also stops after a denied answer", async () => {
    const geocode = jest.fn<GeocodeFn>(async () => ({ status: "denied" as const }));
    const g = new RunGeocoder({ geocode, maxCalls: 10, logger: silent });
    await g.resolve([
      { key: "a", parts: { city: "A" } },
      { key: "b", parts: { city: "B" } },
    ]);
    expect(geocode).toHaveBeenCalledTimes(1);
    expect(g.stoppedReason).toBe("denied");
  });

  it("enforces the per-run lookup cap", async () => {
    const geocode = jest.fn<GeocodeFn>(async (a) => ok(a));
    const warn = jest.fn();
    const g = new RunGeocoder({ geocode, maxCalls: 2, logger: { warn } });
    await g.resolve(["a", "b", "c", "d"].map((k) => ({ key: k, parts: { city: k } })));
    expect(geocode).toHaveBeenCalledTimes(2);
    expect(g.stoppedReason).toBe("cap");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("GeoNames"));
  });

  it("is disabled without a geocode function", async () => {
    const g = new RunGeocoder({ geocode: null, maxCalls: 10, logger: silent });
    const out = await g.resolve([{ key: "a", parts: { city: "A" } }]);
    expect(g.stoppedReason).toBe("disabled");
    expect(out.get("a")).toBeNull();
  });

  it("memoises a failed lookup for the run", async () => {
    const geocode = jest.fn<GeocodeFn>(async () => ({ status: "error" as const, message: "boom" }));
    const g = new RunGeocoder({ geocode, maxCalls: 10, logger: silent });
    await g.resolve([{ key: "a", parts: { city: "A" } }]);
    await g.resolve([{ key: "a", parts: { city: "A" } }]);
    expect(geocode).toHaveBeenCalledTimes(1);
    expect(g.stoppedReason).toBeNull();
  });
});

describe("RunGeocoder with the bundled gazetteer", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("fills coordinates and makes no network call", async () => {
    const fetchSpy = jest.spyOn(globalThis, "fetch");
    const g = new RunGeocoder({ geocode: gazetteerGeocoder(), maxCalls: 10, logger: silent });
    const out = await g.resolve([
      { key: "austin|tx|us", parts: { city: "Austin", state: "TX", country: "US" } },
      { key: "remote||", parts: { city: "Remote" } },
    ]);
    expect(Number(out.get("austin|tx|us")?.latitude)).toBeCloseTo(30.267, 2);
    expect(Number(out.get("austin|tx|us")?.longitude)).toBeCloseTo(-97.743, 2);
    expect(out.get("remote||")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("takes the gazetteer's coordinates for a key that has stored ones, and makes no stored lookup", async () => {
    // A store that would answer with other (formerly Google's) coordinates for the key.
    const lookup = {
      findCoordsForLocations: jest.fn(async () => new Map([["austin|tx|us", { latitude: "1", longitude: "2" }]])),
      loadStoredCoords: jest.fn(async () => new Map([["austin|tx|us", { latitude: "1", longitude: "2" }]])),
    };
    const deps = { lookup, geocode: gazetteerGeocoder(), maxCalls: 10, logger: silent };
    const g = new RunGeocoder(deps as ConstructorParameters<typeof RunGeocoder>[0]);
    const out = await g.resolve([{ key: "austin|tx|us", parts: { city: "Austin", state: "TX", country: "US" } }]);
    expect(Number(out.get("austin|tx|us")?.latitude)).toBeCloseTo(30.267, 2);
    expect(lookup.findCoordsForLocations).not.toHaveBeenCalled();
    expect(lookup.loadStoredCoords).not.toHaveBeenCalled();
  });
});

describe("RunGeocoder + GeocodeMemo (across runs of one process)", () => {
  function clock(start = 1_000_000) {
    let t = start;
    return { now: () => t, advance: (ms: number) => (t += ms) };
  }
  const HOUR = 60 * 60 * 1000;

  it("serves coordinates and no-match verdicts from the process memo on the next run", async () => {
    const c = clock();
    const shared = new GeocodeMemo({ now: c.now });
    const geocode = jest.fn<GeocodeFn>(async (a) => (a.startsWith("Nowhere") ? { status: "zero_results" as const } : ok(a)));
    const reqs = [
      { key: "paris||fr", parts: { city: "Paris", country: "FR" } },
      { key: "nowhere||", parts: { city: "Nowhere" } },
    ];

    await new RunGeocoder({ geocode, maxCalls: 10, logger: silent, shared }).resolve(reqs);
    expect(geocode).toHaveBeenCalledTimes(2);

    const run2 = new RunGeocoder({ geocode, maxCalls: 10, logger: silent, shared });
    const out = await run2.resolve(reqs);
    expect(geocode).toHaveBeenCalledTimes(2);
    expect(out.get("paris||fr")).toEqual(ok("Paris, , FR").coords);
    expect(out.get("nowhere||")).toBeNull();
    expect(run2.calls).toBe(0);
    expect(run2.reused).toBe(1);

    // A no-match verdict is retried once its TTL (24 h) is over.
    c.advance(25 * HOUR);
    await new RunGeocoder({ geocode, maxCalls: 10, logger: silent, shared }).resolve([reqs[1]!]);
    expect(geocode).toHaveBeenCalledTimes(3);
  });

  it("retries a failed lookup only after its short TTL", async () => {
    const c = clock();
    const shared = new GeocodeMemo({ now: c.now });
    const geocode = jest.fn<GeocodeFn>(async () => ({ status: "error" as const, message: "boom" }));
    const run = () =>
      new RunGeocoder({ geocode, maxCalls: 5, logger: silent, shared }).resolve([{ key: "a", parts: { city: "A" } }]);
    await run();
    await run();
    expect(geocode).toHaveBeenCalledTimes(1);
    c.advance(2 * HOUR);
    await run();
    expect(geocode).toHaveBeenCalledTimes(2);
  });

  it("keeps the geocoder off for the whole process for a while after a quota answer", async () => {
    const c = clock();
    const shared = new GeocodeMemo({ now: c.now });
    const quota = jest.fn<GeocodeFn>(async () => ({ status: "quota" as const }));
    await new RunGeocoder({ geocode: quota, maxCalls: 5, logger: silent, shared }).resolve([{ key: "a", parts: { city: "A" } }]);
    const warn = jest.fn();
    const next = new RunGeocoder({ geocode: quota, maxCalls: 5, logger: { warn }, shared });
    expect(next.stoppedReason).toBe("quota");
    await next.resolve([{ key: "b", parts: { city: "B" } }]);
    expect(quota).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("paused"));

    c.advance(2 * HOUR);
    expect(new RunGeocoder({ geocode: quota, maxCalls: 5, logger: silent, shared }).stoppedReason).toBeNull();
  });

  it("is bounded: the oldest entries are evicted first", () => {
    const shared = new GeocodeMemo({ maxEntries: 2 });
    shared.setCoords("a", { latitude: "1", longitude: "1" });
    shared.setUnresolvable("b");
    shared.setCoords("c", { latitude: "3", longitude: "3" });
    expect(shared.size).toBe(2);
    expect(shared.get("a")).toBeUndefined();
    expect(shared.get("b")).toEqual({ kind: "unresolvable" });
  });
});

describe("no Google geocoding in the sync or the app", () => {
  const root = path.resolve(__dirname, "../../../..");
  // Built from parts so this file does not match itself.
  const needle = ["maps.googleapis.com", "maps", "api", "geocode"].join("/");

  function filesUnder(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === "node_modules" ? [] : filesUnder(full);
      return /\.(ts|tsx|js|mjs|cjs)$/.test(entry.name) ? [full] : [];
    });
  }

  it.each(["packages/triggers/src", "apps/web/app"])("no file under %s calls the Geocoding API", (dir) => {
    const hits = filesUnder(path.join(root, dir)).filter((file) => fs.readFileSync(file, "utf8").includes(needle));
    expect(hits.map((file) => path.relative(root, file))).toEqual([]);
  });
});
