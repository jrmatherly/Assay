import { describe, it, expect } from "@jest/globals";
import * as path from "node:path";
import { countryCodeOf, gazetteerGeocoder, gazetteerHeader, gazetteerPath, locateAddress, type GazetteerPoint } from "./gazetteer";

const geocode = gazetteerGeocoder();

/** Coordinates of the place `address` resolves to, as numbers, or null. */
function point(address: string): { lat: number; lng: number } | null {
  const found: GazetteerPoint | null = locateAddress(address);
  return found ? { lat: Number(found.latitude), lng: Number(found.longitude) } : null;
}

function expectNear(address: string, lat: number, lng: number) {
  const found = point(address);
  expect(found).not.toBeNull();
  expect(found!.lat).toBeCloseTo(lat, 2);
  expect(found!.lng).toBeCloseTo(lng, 2);
}

function expectInside(address: string, box: { south: number; north: number; west: number; east: number }) {
  const found = point(address);
  expect(found).not.toBeNull();
  expect(found!.lat).toBeGreaterThan(box.south);
  expect(found!.lat).toBeLessThan(box.north);
  expect(found!.lng).toBeGreaterThan(box.west);
  expect(found!.lng).toBeLessThan(box.east);
}

const AUSTIN_TX = [30.26715, -97.74306] as const;
const GERMANY = { south: 47.2, north: 55.1, west: 5.8, east: 15.1 };
const NETHERLANDS = { south: 50.7, north: 53.6, west: 3.3, east: 7.3 };

describe("locateAddress", () => {
  it("matches a US city by state code or state name", () => {
    expectNear("Austin, TX, US", ...AUSTIN_TX);
    expectNear("Austin, Texas, United States", ...AUSTIN_TX);
  });

  it("reads the ATS form `US, WA; Seattle`", () => {
    expectNear("US, WA; Seattle", 47.60621, -122.33207);
    expectNear("US, WA; Seattle, United States", 47.60621, -122.33207);
  });

  it("tries a code in the state position as a US state first, then as a country", () => {
    // Wilmington, NC is more populous: the state code decides.
    expectNear("Wilmington, DE", 39.74595, -75.54659);
    expectNear("Berlin, DE", 52.52437, 13.41053);
    expectNear("Berlin, Germany", 52.52437, 13.41053);
  });

  it("picks the most populous place when several match", () => {
    expectNear("Springfield, US", 37.21533, -93.29824); // Springfield, Missouri
  });

  it("returns a point inside the country for a country-only location, by ISO2, ISO3 or name", () => {
    for (const country of ["DE", "DEU", "Germany", "germany"]) expectInside(country, GERMANY);
    expectInside("Netherlands", NETHERLANDS);
    expectInside("The Netherlands", NETHERLANDS);
    expectInside("Germany, Germany", GERMANY);
  });

  it("retries the part before the first comma when the whole city string does not match", () => {
    expectNear("Berlin, Brandenburg", 52.52437, 13.41053);
  });

  it("matches accented, ASCII and alternate names alike", () => {
    expectNear("København", 55.67594, 12.56553);
    expectNear("Copenhagen", 55.67594, 12.56553);
    expectNear("COPENHAGEN, Denmark", 55.67594, 12.56553);
  });

  it("matches nothing for a remote, regional or empty location", () => {
    for (const address of ["Remote", "Greater London", "", "  ", "EMEA", "Anywhere"]) {
      expect(locateAddress(address)).toBeNull();
    }
  });
});

describe("gazetteerGeocoder", () => {
  it("answers ok with string coordinates, and zero_results (never quota or denied) for no match", async () => {
    const austin = await geocode("Austin, TX, US");
    expect(austin.status).toBe("ok");
    if (austin.status === "ok") {
      expect(typeof austin.coords.latitude).toBe("string");
      expect(Number(austin.coords.latitude)).toBeCloseTo(AUSTIN_TX[0], 2);
    }
    expect(await geocode("Remote")).toEqual({ status: "zero_results" });
    expect(await geocode("Greater London")).toEqual({ status: "zero_results" });
  });
});

describe("countryCodeOf", () => {
  it("maps ISO2, ISO3, names and aliases to ISO2", () => {
    expect(countryCodeOf("DE")).toBe("DE");
    expect(countryCodeOf("deu")).toBe("DE");
    expect(countryCodeOf("Germany")).toBe("DE");
    expect(countryCodeOf(" united states ")).toBe("US");
    expect(countryCodeOf("USA")).toBe("US");
    expect(countryCodeOf("U.S.")).toBe("US");
    expect(countryCodeOf("UK")).toBe("GB");
    expect(countryCodeOf("Netherlands")).toBe("NL");
    expect(countryCodeOf("The Netherlands")).toBe("NL");
    expect(countryCodeOf("Türkiye")).toBe("TR");
  });

  it("is null for anything that is not a country", () => {
    for (const value of ["", "EMEA", "Remote", "Europe", "XX", "Berlin"]) expect(countryCodeOf(value)).toBeNull();
  });
});

describe("the data file", () => {
  it("is found from the repository root or from apps/web, and the error names both paths otherwise", () => {
    const root = path.resolve(__dirname, "../../../..");
    const file = path.join(root, "packages/triggers/data/gazetteer.json.gz");
    expect(gazetteerPath(root)).toBe(file);
    expect(gazetteerPath(path.join(root, "apps/web"))).toBe(file);
    expect(() => gazetteerPath("/nowhere/a/b")).toThrow(
      "looked for /nowhere/a/b/packages/triggers/data/gazetteer.json.gz and /nowhere/packages/triggers/data/gazetteer.json.gz",
    );
  });

  it("names its source, licence and download date in its header", () => {
    const header = gazetteerHeader();
    expect(header.source).toContain("GeoNames");
    expect(header.licence).toBe("CC BY 4.0");
    expect(header.downloaded).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Object.keys(header.files).sort()).toEqual([
      "admin1CodesASCII.txt",
      "cities5000.zip",
      "countryInfo.txt",
      "shapes_simplified_low.json.zip",
    ]);
  });
});
