/**
 * Writes `packages/triggers/data/gazetteer.json.gz`, the GeoNames gazetteer the job sync geocodes
 * from (`src/ingest/gazetteer.ts`). Run from the repository root:
 *
 *   pnpm --filter @ever-hust/triggers build-gazetteer [--cache <dir>]
 *
 * It downloads four GeoNames files (into `<dir>` when given, reusing what is there, else into a new
 * temporary directory), trims them and writes the data file with the files' `Last-Modified` dates
 * and the download date in its header. Needs `unzip` on the PATH. Licence and attribution:
 * `packages/triggers/data/README.md`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { normalizePlace, type GazetteerFile } from "../src/ingest/gazetteer.ts";

const BASE_URL = "https://download.geonames.org/export/dump/";
const FILES = ["cities5000.zip", "admin1CodesASCII.txt", "countryInfo.txt", "shapes_simplified_low.json.zip"] as const;
const OUTPUT = join(import.meta.dirname, "../data/gazetteer.json.gz");
/** Alternate names shorter than this are mostly codes ("LON"), which would match other text. */
const MIN_ALTERNATE_NAME_LENGTH = 3;
const LATIN_ONLY = /^[\p{Script=Latin}0-9 &()]*\p{Script=Latin}[\p{Script=Latin}0-9 &()]*$/u;

type Ring = Array<[number, number]>; // [lng, lat]
type Polygon = Ring[]; // outer ring, then holes

async function download(dir: string): Promise<Record<string, string>> {
  const dates: Record<string, string> = {};
  for (const name of FILES) {
    const path = join(dir, name);
    const datePath = `${path}.last-modified`;
    if (existsSync(path) && existsSync(datePath)) {
      dates[name] = readFileSync(datePath, "utf8").trim();
      continue;
    }
    const res = await fetch(BASE_URL + name);
    if (!res.ok) throw new Error(`GET ${BASE_URL + name}: HTTP ${res.status}`);
    writeFileSync(path, Buffer.from(await res.arrayBuffer()));
    dates[name] = res.headers.get("last-modified") ?? "unknown";
    writeFileSync(datePath, dates[name]);
  }
  return dates;
}

const unzip = (zip: string, entry: string) =>
  execFileSync("unzip", ["-p", zip, entry], { maxBuffer: 256 * 1024 * 1024 }).toString("utf8");

const rows = (text: string) =>
  text
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => line.split("\t"));

/** Signed area and centroid of a ring (shoelace), in degrees. */
function ringCentroid(ring: Ring): { area: number; lng: number; lat: number } {
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x0, y0] = ring[j]!;
    const [x1, y1] = ring[i]!;
    const cross = x0 * y1 - x1 * y0;
    area += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  area /= 2;
  return area === 0 ? { area, lng: ring[0]![0], lat: ring[0]![1] } : { area, lng: cx / (6 * area), lat: cy / (6 * area) };
}

/** Where a horizontal line at `lat` crosses the polygon's rings, sorted by longitude. */
function crossings(polygon: Polygon, lat: number): number[] {
  const xs: number[] = [];
  for (const ring of polygon) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x0, y0] = ring[j]!;
      const [x1, y1] = ring[i]!;
      if (y0 > lat !== y1 > lat) xs.push(x0 + ((lat - y0) * (x1 - x0)) / (y1 - y0));
    }
  }
  return xs.sort((a, b) => a - b);
}

/**
 * The country's point: the centroid of its largest polygon, snapped into it when the centroid
 * falls outside (a crescent-shaped country): the middle of the widest stretch of land on the
 * centroid's latitude.
 */
function countryPoint(polygons: Polygon[]): [number, number] {
  const main = polygons
    .map((polygon) => ({ polygon, ...ringCentroid(polygon[0]!) }))
    .sort((a, b) => Math.abs(b.area) - Math.abs(a.area))[0]!;
  const xs = crossings(main.polygon, main.lat);
  let inside = false;
  let best: [number, number] | null = null;
  for (let i = 0; i + 1 < xs.length; i += 2) {
    if (main.lng >= xs[i]! && main.lng <= xs[i + 1]!) inside = true;
    if (!best || xs[i + 1]! - xs[i]! > best[1] - best[0]) best = [xs[i]!, xs[i + 1]!];
  }
  const lng = inside || !best ? main.lng : (best[0] + best[1]) / 2;
  return [round(main.lat), round(lng)];
}

const round = (n: number) => Math.round(n * 1e5) / 1e5;

async function main() {
  const cacheFlag = process.argv.indexOf("--cache");
  const dir = cacheFlag > 0 ? process.argv[cacheFlag + 1]! : mkdtempSync(join(tmpdir(), "geonames-"));
  mkdirSync(dir, { recursive: true });
  const files = await download(dir);

  const countryInfo = rows(readFileSync(join(dir, "countryInfo.txt"), "utf8"));
  const isoByGeonameId = new Map(countryInfo.map((c) => [c[16]!, c[0]!]));
  const shapes = JSON.parse(unzip(join(dir, "shapes_simplified_low.json.zip"), "shapes_simplified_low.json")) as {
    features: Array<{
      properties: { geoNameId: string };
      geometry: { type: "Polygon"; coordinates: Polygon } | { type: "MultiPolygon"; coordinates: Polygon[] };
    }>;
  };
  const points = new Map<string, [number, number]>();
  for (const { properties, geometry } of shapes.features) {
    const iso2 = isoByGeonameId.get(properties.geoNameId);
    if (!iso2) continue;
    points.set(iso2, countryPoint(geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates));
  }

  const cities = rows(unzip(join(dir, "cities5000.zip"), "cities5000.txt"))
    .map((c) => {
      const keys = new Set([normalizePlace(c[1]!), normalizePlace(c[2]!)]);
      for (const alt of c[3]!.split(",")) {
        const key = normalizePlace(alt);
        if (key.length >= MIN_ALTERNATE_NAME_LENGTH && LATIN_ONLY.test(key)) keys.add(key);
      }
      keys.delete("");
      const city: GazetteerFile["cities"][number] = [round(Number(c[4])), round(Number(c[5])), c[8]!, c[10]!, [...keys].join("|")];
      return { city, population: Number(c[14]) || 0, id: Number(c[0]) };
    })
    .sort((a, b) => b.population - a.population || a.id - b.id)
    .map((c) => c.city);

  const data: GazetteerFile = {
    source: "GeoNames (geonames.org): cities5000, admin1CodesASCII, countryInfo, shapes_simplified_low",
    licence: "CC BY 4.0",
    attribution: "Contains data from GeoNames (geonames.org), CC BY 4.0",
    files,
    downloaded: new Date(statSync(join(dir, "cities5000.zip")).mtime).toISOString().slice(0, 10),
    countries: countryInfo.map((c) => {
      const point = points.get(c[0]!);
      return [c[0]!, c[1]!, c[4]!, point?.[0] ?? null, point?.[1] ?? null];
    }),
    admin1: rows(readFileSync(join(dir, "admin1CodesASCII.txt"), "utf8")).map((a) => {
      const [iso2, code] = a[0]!.split(".");
      return [iso2!, code!, a[1]!, a[2]!];
    }),
    cities,
  };
  const gz = gzipSync(JSON.stringify(data), { level: 9 });
  writeFileSync(OUTPUT, gz);
  console.log(
    `wrote ${OUTPUT}: ${cities.length} cities, ${points.size} country points, ${data.admin1.length} admin1 areas, ${(gz.length / 1024 / 1024).toFixed(2)} MB`,
  );
}

await main();
