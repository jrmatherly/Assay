/**
 * Geocoding for the job sync (spec 01a FR-8).
 *
 * Resolution order for a location:
 *   1. the run memo (a location already resolved earlier in this run),
 *   2. the process memo ({@link GeocodeMemo}, shared by every run of this process for a TTL):
 *      coordinates, or "unresolvable" (no match, or a failed lookup; not retried until the TTL ends),
 *   3. the injected {@link GeocodeFn}: in production the bundled GeoNames gazetteer
 *      (`gazetteer.ts`), at most `maxCalls` lookups per run. The sync never sends a location to
 *      Google, and never reuses coordinates stored on other rows: those may be Google's, which its
 *      terms allow keeping for 30 days only.
 */

export interface LocationParts {
  city?: string | null;
  state?: string | null;
  country?: string | null;
}

export interface Coords {
  latitude: string;
  longitude: string;
}

export type GeocodeOutcome =
  | { status: "ok"; coords: Coords }
  | { status: "zero_results" }
  | { status: "quota" }
  | { status: "denied" }
  | { status: "error"; message: string };

export type GeocodeFn = (address: string) => Promise<GeocodeOutcome>;

export type GeocoderStopReason = "quota" | "denied" | "cap" | "disabled";

export interface GeocoderLogger {
  warn(message: string): void;
}

const norm = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

/** Normalised `city|state|country` key (trimmed, lower-cased); `null` when all three parts are empty. */
export function locationKey(parts: LocationParts): string | null {
  const city = norm(parts.city);
  const state = norm(parts.state);
  const country = norm(parts.country);
  if (!city && !state && !country) return null;
  return `${city}|${state}|${country}`;
}

/**
 * `city, state, country`, empty slots kept ("Richmond, , CA"), so the geocoder knows which field each
 * value came from: dropping the empty state would make "Richmond, CA" read as California. Empty
 * when all three are.
 */
export function geocodeAddress(parts: LocationParts): string {
  const slots = [parts.city, parts.state, parts.country].map((p) => (p ?? "").trim());
  return slots.some(Boolean) ? slots.join(", ") : "";
}

export interface GeocodeRequest {
  key: string;
  parts: LocationParts;
}

export interface GeocodeMemoOptions {
  /** Entries kept (oldest evicted first). Default 20 000. */
  maxEntries?: number;
  /** Resolved coordinates. Default 24 h. */
  coordsTtlMs?: number;
  /** No match. Default 24 h. */
  unresolvableTtlMs?: number;
  /** A lookup failed (transient). Default 1 h. */
  errorTtlMs?: number;
  /** The geocoder is left alone after a quota or denied answer. Default 1 h. */
  blockMs?: number;
  now?: () => number;
}

export type GeocodeMemoEntry = { kind: "coords"; coords: Coords } | { kind: "unresolvable" };

const HOUR_MS = 60 * 60 * 1000;

/**
 * Process-level geocoding memo with TTLs, shared by every sync run of the process (the web pod), so
 * a location repeated across runs is looked up once a day.
 */
export class GeocodeMemo {
  private readonly entries = new Map<string, { entry: GeocodeMemoEntry; expires: number }>();
  private blockedUntil = 0;
  private blockedReason: "quota" | "denied" | null = null;
  private readonly opts: Required<Omit<GeocodeMemoOptions, "now">>;
  private readonly now: () => number;

  constructor(options: GeocodeMemoOptions = {}) {
    this.opts = {
      maxEntries: options.maxEntries ?? 20_000,
      coordsTtlMs: options.coordsTtlMs ?? 24 * HOUR_MS,
      unresolvableTtlMs: options.unresolvableTtlMs ?? 24 * HOUR_MS,
      errorTtlMs: options.errorTtlMs ?? HOUR_MS,
      blockMs: options.blockMs ?? HOUR_MS,
    };
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.entries.size;
  }

  get(key: string): GeocodeMemoEntry | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (hit.expires <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return hit.entry;
  }

  setCoords(key: string, coords: Coords): void {
    this.set(key, { kind: "coords", coords }, this.opts.coordsTtlMs);
  }

  /** The location could not be resolved; `transient` = a failed lookup rather than no match. */
  setUnresolvable(key: string, transient = false): void {
    this.set(key, { kind: "unresolvable" }, transient ? this.opts.errorTtlMs : this.opts.unresolvableTtlMs);
  }

  /** Keep the geocoder off for every run of this process for a while (quota / denied). */
  block(reason: "quota" | "denied"): void {
    this.blockedUntil = this.now() + this.opts.blockMs;
    this.blockedReason = reason;
  }

  /** The reason the geocoder is currently off for this process, or null. */
  blocked(): "quota" | "denied" | null {
    return this.blockedUntil > this.now() ? this.blockedReason : null;
  }

  private set(key: string, entry: GeocodeMemoEntry, ttlMs: number): void {
    this.entries.delete(key); // re-insert: Map order is the eviction order
    this.entries.set(key, { entry, expires: this.now() + ttlMs });
    while (this.entries.size > this.opts.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}

/** The memo shared by every sync run of this process (production wiring). */
export const processGeocodeMemo = new GeocodeMemo();

export class RunGeocoder {
  /** Lookups made this run. */
  calls = 0;
  /** Requests (rows) that got coordinates without their own lookup (served by the memo). */
  reused = 0;
  stoppedReason: GeocoderStopReason | null;

  private readonly memo = new Map<string, Coords | null>();

  constructor(
    private readonly deps: {
      geocode: GeocodeFn | null;
      maxCalls: number;
      logger?: GeocoderLogger;
      /** Cross-run memo (default: none — the run memo only). */
      shared?: GeocodeMemo;
    },
  ) {
    this.stoppedReason = deps.geocode ? (deps.maxCalls > 0 ? null : "cap") : "disabled";
    const blocked = this.stoppedReason === null ? deps.shared?.blocked() : null;
    if (blocked) {
      this.stoppedReason = blocked;
      deps.logger?.warn(`[jobs-sync] geocoding is paused for this process (${blocked} answer earlier); none this run`);
    }
  }

  /**
   * Resolve coordinates for a batch of requests (one per row; keys may repeat). Returns a map
   * key → coordinates (or null when the location could not be resolved this run).
   */
  async resolve(requests: GeocodeRequest[]): Promise<Map<string, Coords | null>> {
    const result = new Map<string, Coords | null>();
    if (requests.length === 0) return result;

    const firstParts = new Map<string, LocationParts>();
    for (const r of requests) if (!firstParts.has(r.key)) firstParts.set(r.key, r.parts);

    const { shared } = this.deps;
    const calledNow = new Set<string>();
    for (const key of firstParts.keys()) {
      // 1) Run memo, then the process memo.
      if (this.memo.has(key)) {
        result.set(key, this.memo.get(key) ?? null);
        continue;
      }
      const hit = shared?.get(key);
      if (hit) {
        const coords = hit.kind === "coords" ? hit.coords : null;
        this.memo.set(key, coords);
        result.set(key, coords);
        continue;
      }

      // 2) The geocoder, while the run has lookups left.
      if (this.stoppedReason === null && this.calls >= this.deps.maxCalls) {
        this.stop("cap", `per-run cap of ${this.deps.maxCalls} GeoNames lookups reached`);
      }
      if (this.stoppedReason !== null) {
        this.memo.set(key, null);
        result.set(key, null);
        continue;
      }
      const outcome = await this.deps.geocode!(geocodeAddress(firstParts.get(key)!));
      this.calls++;
      calledNow.add(key);
      const coords = outcome.status === "ok" ? outcome.coords : null;
      this.memo.set(key, coords);
      result.set(key, coords);
      switch (outcome.status) {
        case "ok":
          shared?.setCoords(key, outcome.coords);
          break;
        case "zero_results":
          shared?.setUnresolvable(key);
          break;
        case "quota":
        case "denied":
          shared?.block(outcome.status);
          this.stop(outcome.status, `the geocoder answered ${outcome.status}`);
          break;
        case "error":
          // Transient: not retried in this run, nor by this process for a short while.
          shared?.setUnresolvable(key, true);
          this.deps.logger?.warn(`[jobs-sync] GeoNames lookup failed: ${outcome.message}`);
          break;
      }
    }

    // Reuse accounting, per row: the first row of a key resolved by a lookup made now "owns" that
    // lookup; every other row that got coordinates was served without one.
    const ownerSeen = new Set<string>();
    for (const r of requests) {
      if (!result.get(r.key)) continue;
      if (calledNow.has(r.key) && !ownerSeen.has(r.key)) {
        ownerSeen.add(r.key);
        continue;
      }
      this.reused++;
    }
    return result;
  }

  private stop(reason: GeocoderStopReason, message: string): void {
    if (this.stoppedReason !== null) return;
    this.stoppedReason = reason;
    this.deps.logger?.warn(`[jobs-sync] ${message}; no more geocoding this run`);
  }
}
