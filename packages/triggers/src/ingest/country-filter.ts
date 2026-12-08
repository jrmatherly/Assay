import type { JobPostDto } from "@ever-hust/jobs-api";
import { countryCodeOf, normalizePlace } from "./gazetteer";

/**
 * Region names wholly outside the US. A job placed only in one of them is outside the US; a region
 * that holds the US ("North America", "Americas") or no place at all ("Remote", "Worldwide") is
 * not recognised and adds nothing.
 */
const NON_US_REGIONS = new Set(
  ["Europe", "EMEA", "APAC", "LATAM", "Asia", "Africa", "Oceania", "South America"].map(normalizePlace),
);

/** What {@link jobCountries} holds for a non-US region: never an ISO2 code, so never allowed. */
const NON_US_REGION = "region";

function placeOf(value: string | undefined): string | null {
  if (!value) return null;
  return NON_US_REGIONS.has(normalizePlace(value)) ? NON_US_REGION : countryCodeOf(value);
}

/**
 * The ISO2 codes of a job's `location.country`, every `locations[].country` and `countryCode`.
 * Values that name no country add nothing; a region wholly outside the US adds one place that no
 * allowed list holds.
 */
export function jobCountries(job: JobPostDto): Set<string> {
  const found = new Set<string>();
  for (const value of [job.location?.country, ...(job.locations ?? []).map((l) => l.country), job.countryCode]) {
    const place = placeOf(value);
    if (place) found.add(place);
  }
  return found;
}

/**
 * True only when `allowed` is non-empty, the job has at least one recognised place, and none is
 * allowed. A job with no recognised country is kept.
 */
export function outsideCountries(job: JobPostDto, allowed: ReadonlySet<string>): boolean {
  if (allowed.size === 0) return false;
  const places = jobCountries(job);
  if (places.size === 0) return false;
  for (const place of places) if (allowed.has(place)) return false;
  return true;
}
