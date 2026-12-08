import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { GeocodeFn } from "./geocoder";

/**
 * Offline geocoding from a bundled GeoNames file (`packages/triggers/data/gazetteer.json.gz`,
 * written by `packages/triggers/scripts/build-gazetteer.ts`; source and licence in
 * `packages/triggers/data/README.md`). The job sync never sends a location to Google: Google's
 * terms allow keeping its coordinates for 30 days only, and its daily quota ran out every hour.
 *
 * Matching (city level, nothing finer):
 * - country by ISO2, ISO3, name or alias;
 * - state by admin1 code or name; a state code with no country given is tried as a US state (or a
 *   Canadian province abbreviation) first ("Wilmington, DE, " is Delaware). The sync's address keeps
 *   its three slots (`geocodeAddress`), so "Richmond, , CA" is Canada; in two-part free text the
 *   second part may be either, and a code there is tried as a US state, then as a country;
 * - city by name, ASCII name or Latin-script alternate name, case- and accent-insensitive, the most
 *   populous match winning;
 * - the ATS form `US, WA; Seattle`;
 * - a country-only location gets the country's point (inside its main polygon).
 */

const GAZETTEER_FILE = "gazetteer.json.gz";

export interface GazetteerHeader {
  source: string;
  licence: string;
  attribution: string;
  /** `Last-Modified` of each GeoNames file used: GeoNames dumps carry no version number. */
  files: Record<string, string>;
  /** UTC date (YYYY-MM-DD) the files were downloaded. */
  downloaded: string;
}

/** The data file: the header, then the trimmed tables. */
export interface GazetteerFile extends GazetteerHeader {
  /** `[iso2, iso3, name, lat, lng]`; lat/lng null when GeoNames has no shape for the country. */
  countries: Array<[string, string, string, number | null, number | null]>;
  /** `[iso2, admin1 code, name, ascii name]`. */
  admin1: Array<[string, string, string, string]>;
  /** `[lat, lng, iso2, admin1 code, "key|key|…"]`, most populous first; keys are {@link normalizePlace}d. */
  cities: Array<[number, number, string, string, string]>;
}

export interface GazetteerPoint {
  latitude: string;
  longitude: string;
}

const FOLDED: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i", ħ: "h" };

/** Case-, accent- and punctuation-insensitive form of a place name. The data file's keys use it too. */
export function normalizePlace(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[øæœßłđðþıħ]/g, (c) => FOLDED[c]!)
    .replace(/[.'’`]/g, "")
    .replace(/[-_/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Names GeoNames' `countryInfo.txt` does not use (already {@link normalizePlace}d). */
const COUNTRY_ALIASES: Record<string, string> = {
  us: "US",
  usa: "US",
  "united states of america": "US",
  uk: "GB",
  "great britain": "GB",
  britain: "GB",
  england: "GB",
  scotland: "GB",
  wales: "GB",
  "northern ireland": "GB",
  netherlands: "NL",
  holland: "NL",
  turkiye: "TR",
  "russian federation": "RU",
  korea: "KR",
  "republic of korea": "KR",
  "hong kong sar": "HK",
  "hong kong sar china": "HK",
  "macao sar china": "MO",
  "czech republic": "CZ",
  "viet nam": "VN",
  uae: "AE",
  "ivory coast": "CI",
  "cote divoire": "CI",
  burma: "MM",
  "cabo verde": "CV",
  swaziland: "SZ",
  macedonia: "MK",
  "north macedonia": "MK",
  "democratic republic of the congo": "CD",
  "dr congo": "CD",
  palestine: "PS",
  "state of palestine": "PS",
  "vatican city": "VA",
};

/** Canada's provinces by postal abbreviation; GeoNames numbers them. */
const CANADA_PROVINCES: Record<string, string> = {
  AB: "01", BC: "02", MB: "03", NB: "04", NL: "05", NS: "07", ON: "08", PE: "09", QC: "10", SK: "11", YT: "12", NT: "13", NU: "14",
};

interface Gazetteer {
  header: GazetteerHeader;
  /** ISO2 → the country's point, or null. */
  points: Map<string, [number, number] | null>;
  /** Normalised ISO2, ISO3, name or alias → ISO2. */
  countryCodes: Map<string, string>;
  /** `CC.code` of every admin1 area. */
  admin1Codes: Set<string>;
  /** Normalised admin1 name → its `CC.code`s. */
  admin1ByName: Map<string, string[]>;
  /** Normalised city key → indexes into `cities`, most populous first. */
  cityIndex: Map<string, number[]>;
  cities: GazetteerFile["cities"];
}

let loaded: Gazetteer | null = null;

/**
 * The data file's path, from `process.cwd()`: the repository root (tests, scripts) or `apps/web`
 * (the app; `@ever-hust/triggers` is bundled into `.next/server/chunks`, so the module's own
 * directory says nothing about where the file is).
 */
export function gazetteerPath(cwd = process.cwd()): string {
  const candidates = [
    join(cwd, "packages/triggers/data", GAZETTEER_FILE),
    join(cwd, "../../packages/triggers/data", GAZETTEER_FILE),
  ];
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error(`GeoNames gazetteer not found; looked for ${candidates.join(" and ")}`);
  return found;
}

/**
 * A country name's lookup key: {@link normalizePlace}, with "&" read as "and" ("Bosnia &
 * Herzegovina" is GeoNames' "Bosnia and Herzegovina") and a leading "the" dropped.
 */
function countryKey(value: string): string {
  return normalizePlace(value.replace(/&/g, " and ")).replace(/^the /, "");
}

function load(): Gazetteer {
  if (loaded) return loaded;
  const file = JSON.parse(gunzipSync(readFileSync(gazetteerPath())).toString("utf8")) as GazetteerFile;

  const points = new Map<string, [number, number] | null>();
  const countryCodes = new Map<string, string>();
  for (const [iso2, iso3, name, lat, lng] of file.countries) {
    points.set(iso2, lat === null || lng === null ? null : [lat, lng]);
    countryCodes.set(iso2.toLowerCase(), iso2);
    countryCodes.set(iso3.toLowerCase(), iso2);
    countryCodes.set(countryKey(name), iso2);
  }
  for (const [alias, iso2] of Object.entries(COUNTRY_ALIASES)) if (points.has(iso2)) countryCodes.set(alias, iso2);

  const admin1Codes = new Set<string>();
  const admin1ByName = new Map<string, string[]>();
  for (const [iso2, code, name, ascii] of file.admin1) {
    const id = `${iso2}.${code}`;
    admin1Codes.add(id);
    for (const key of new Set([normalizePlace(name), normalizePlace(ascii)])) {
      const list = admin1ByName.get(key);
      if (list) list.push(id);
      else admin1ByName.set(key, [id]);
    }
  }

  const cityIndex = new Map<string, number[]>();
  file.cities.forEach((city, i) => {
    for (const key of city[4].split("|")) {
      const list = cityIndex.get(key);
      if (list) list.push(i);
      else cityIndex.set(key, [i]);
    }
  });

  const { source, licence, attribution, files, downloaded } = file;
  loaded = {
    header: { source, licence, attribution, files, downloaded },
    points,
    countryCodes,
    admin1Codes,
    admin1ByName,
    cityIndex,
    cities: file.cities,
  };
  return loaded;
}

/** The data file's header (source, licence, GeoNames file dates, download date). */
export function gazetteerHeader(): GazetteerHeader {
  return load().header;
}

/**
 * ISO2 code for a country given as ISO2, ISO3, name or alias ("USA", "UK", "Netherlands"), or
 * null when it is not a country. A map lookup once the file is loaded.
 */
export function countryCodeOf(value: string): string | null {
  const key = countryKey(value);
  return key ? (load().countryCodes.get(key) ?? null) : null;
}

/** The `CC.code`s a state text names, within `country` when given; null when it names none. */
function statesOf(g: Gazetteer, country: string | null, text: string | undefined): Set<string> | null {
  if (!text) return null;
  const out = new Set<string>();
  const code = text.trim().toUpperCase();
  if (/^[A-Z0-9]{1,3}$/.test(code)) {
    for (const cc of country ? [country] : ["US", "CA"]) {
      const id = `${cc}.${cc === "CA" ? (CANADA_PROVINCES[code] ?? code) : code}`;
      if (g.admin1Codes.has(id)) {
        out.add(id);
        break;
      }
    }
  }
  for (const id of g.admin1ByName.get(normalizePlace(text)) ?? []) {
    if (!country || id.startsWith(`${country}.`)) out.add(id);
  }
  return out.size > 0 ? out : null;
}

/** The most populous city named `text`, in `country` and one of `states` when given. */
function cityPoint(g: Gazetteer, text: string, country: string | null, states: Set<string> | null): [number, number] | null {
  for (const i of g.cityIndex.get(normalizePlace(text)) ?? []) {
    const [lat, lng, cc, admin1] = g.cities[i]!;
    if (country && cc !== country) continue;
    if (states && !states.has(`${cc}.${admin1}`)) continue;
    return [lat, lng];
  }
  return null;
}

/** `city[, state]` within `country`, the state dropped when no city of that name lies in it. */
function placeIn(g: Gazetteer, parts: string[], country: string | null): [number, number] | null {
  const [city, state] = parts;
  if (!city) return null;
  const states = statesOf(g, country, state);
  return cityPoint(g, city, country, states) ?? (states ? cityPoint(g, city, country, null) : null);
}

/**
 * A `city, state, country` address by position (what `geocodeAddress` writes: three slots, empty ones
 * kept). An empty country slot means none was given, so only then is a state code tried in the US
 * first; an empty state slot means no state lookup, unless the city slot carries one after a comma.
 */
function locateSlots(g: Gazetteer, cityParts: string[], stateText: string, countryText: string): [number, number] | null {
  let country = countryText ? countryCodeOf(countryText) : null;
  let state = stateText;
  // No country slot, and a country (not a state) in the state slot: "Perth, UK, " is in the UK.
  if (!countryText && state && !statesOf(g, null, state)) {
    const named = countryCodeOf(state);
    if (named) {
      country = named;
      state = "";
    }
  }
  if (cityParts.length === 0) return !state && country ? (g.points.get(country) ?? null) : null;
  // A country named in the city field: "Germany, , " or "Finland, , Finland".
  if (cityParts.length === 1 && !state) {
    const named = countryCodeOf(cityParts[0]!);
    if (named && (!country || named === country)) return g.points.get(named) ?? null;
  }
  const states = statesOf(g, country, state || cityParts[1]);
  // The whole city field first, then the part before its first comma.
  for (const name of new Set([cityParts.join(", "), cityParts[0]!])) {
    const found = cityPoint(g, name, country, states) ?? (states ? cityPoint(g, name, country, null) : null);
    if (found) return found;
  }
  return null;
}

/** A free-text location of one or two comma-separated parts (no field positions to go by). */
function locateText(g: Gazetteer, parts: string[]): [number, number] | null {
  if (parts.length === 1) {
    const country = countryCodeOf(parts[0]!);
    return country ? (g.points.get(country) ?? null) : cityPoint(g, parts[0]!, null, null);
  }
  const [city, last] = parts as [string, string];
  // The second part is a state or a country: a code is tried as a US state (or Canadian province) first.
  const usState = statesOf(g, null, /^[A-Za-z]{2}$/.test(last) ? last : undefined);
  const inState = usState && cityPoint(g, city, null, usState);
  if (inState) return inState;
  const country = countryCodeOf(last);
  if (country) {
    // "Germany, Germany": a country named in the city field too.
    return placeIn(g, [city], country) ?? (countryCodeOf(city) === country ? (g.points.get(country) ?? null) : null);
  }
  return placeIn(g, parts, null);
}

function locate(g: Gazetteer, address: string): [number, number] | null {
  // ATS form: "US, WA; Seattle[, …]".
  const ats = /^\s*([A-Za-z]{2})\s*,\s*([A-Za-z0-9]{1,3})\s*;\s*([^,;]+)/.exec(address);
  if (ats) {
    const country = g.countryCodes.get(ats[1]!.toLowerCase());
    if (country) return placeIn(g, [ats[3]!, ats[2]!], country);
  }
  const slots = address.split(",").map((p) => p.trim());
  if (slots.length >= 3) {
    return locateSlots(g, slots.slice(0, -2).filter(Boolean), slots[slots.length - 2]!, slots[slots.length - 1]!);
  }
  const parts = slots.filter(Boolean);
  return parts.length === 0 ? null : locateText(g, parts);
}

/**
 * Coordinates for an address, or null when the gazetteer has no match. Three or more
 * comma-separated parts are read by position from the right (`city, state, country`, as
 * `geocodeAddress` writes them, empty slots included); one or two parts are free text.
 */
export function locateAddress(address: string): GazetteerPoint | null {
  const found = locate(load(), address);
  return found ? { latitude: String(found[0]), longitude: String(found[1]) } : null;
}

/**
 * The sync's geocoder: a lookup in the bundled GeoNames file. No match is `zero_results`, never
 * `quota` or `denied`; a data file that cannot be read is `error`. The file loads on the first call,
 * once per process.
 */
export function gazetteerGeocoder(): GeocodeFn {
  return async (address) => {
    try {
      const found = locateAddress(address);
      return found ? { status: "ok", coords: found } : { status: "zero_results" };
    } catch (err) {
      return { status: "error", message: err instanceof Error ? err.message : String(err) };
    }
  };
}
