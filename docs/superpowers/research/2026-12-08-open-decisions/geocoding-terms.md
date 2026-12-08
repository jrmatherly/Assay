# Geocoding terms: Google's 30-day coordinate cache (2026-12-08)

Research for the open decision in `docs/superpowers/plans/completed/2026-12-07-open-decisions.md` (R9, G3, task C5, "Unresolved questions"). Follows `ops.md` §2. Read-only: code, public terms and pricing pages. No production data was read.

## Recommendation (short)

Stop sending the sync's lookups to Google. Resolve `city|state|country` from a GeoNames city file kept in the repo (CC BY 4.0, permanent storage, no API, no quota, no cost). Keep Google Maps JS only for showing the map. Re-resolve the coordinates already stored, and null the ones the file cannot match, so no Google-derived coordinates stay in `jobs`. This replaces task C5 and makes G3 unnecessary for the sync. A location the file cannot match stays without coordinates and is left off the map.

## 1. What Google's terms say (fetched 2026-12-08)

Sources:
- Google Maps Platform Service Specific Terms (non-EEA), `https://cloud.google.com/maps-platform/terms/maps-service-terms`, current version (previous version dated 2026-11-24).
- Geocoding API policies, `https://developers.google.com/maps/documentation/geocoding/policies`.

Geocoding API, section B.6:
- **6.3.1:** "Customer may temporarily cache latitude (lat) and longitude (lng) values from the Geocoding API for up to 30 consecutive calendar days, after which Customer must delete the cached latitude and longitude values."
- **6.3.2:** lat/lng may be cached indefinitely *only* "solely to support the direct, End User facing functionality of the Customer Application that initiated the request … only where the cache is not used as a replacement for making an additional call", and "logically isolated to the specific End User … must not be used across multiple End Users." Assay's `jobs` coordinates are shared by every user and exist to avoid repeat calls, so this exception does not apply.
- **6.1 / 6.2:** Geocoding content may be used without a map, but "must not [be used] in conjunction with a non-Google map."
- **A.3:** place IDs may be cached indefinitely. That doesn't help here: refreshing coordinates from a place ID is another billed Geocoding call, so storing `place_id` saves nothing.

General terms (§3.2.3(a), quoted on the policies page): do not "pre-fetch, index, store, or redistribute Google Maps Content outside the Services", including geocodes.

### How Assay stands today

| Where | What happens | Against the terms? |
| --- | --- | --- |
| `packages/triggers/src/ingest/geocoder.ts` `RunGeocoder` | Google result written to `jobs.latitude/longitude` | Allowed for 30 days |
| `job-store.ts:872` `findCoordsForLocations`, `:887` `loadStoredCoords` (queries `buildLocationReuseQuery` / `buildStoredCoordsQuery`, `:548`, `:569`) | Reuses any stored row's coordinates for a new row with the same key, with no age limit | **Yes**, after day 30 |
| `jobs` rows | Coordinates are kept as long as the row exists: cleanup deletes jobs only after `STALE_JOB_AGE_DAYS` = 90 (`packages/triggers/src/work/cleanup.ts:58`), and cleanup defaults to dry-run | **Yes**, after day 30 |
| `apps/web/app/api/admin/geocode/route.ts` | Admin backfill writes Google coordinates into `jobs` | Same as the sync |
| `apps/web/app/api/v1/jobs/route.ts:141`, `[jobId]/route.ts:99` | Return `latitude/longitude` to API-key clients | Likely §3.2.3(a) "redistribute … outside the Services", whatever the age |
| `apps/web/components/canvas/google-map-view.tsx`, `components/jobs/job-location-map.tsx` | Show the coordinates on a Google Maps JS map (`@googlemaps/js-api-loader`, `@googlemaps/markerclusterer`) | No: the map is Google's, so 6.2 is met |
| `apps/web/app/api/geocode/route.ts` | User-facing proxy, stores nothing | No. It also has no caller in `apps/web/components` or `apps/web/hooks` |

No non-Google map exists in `apps/web`, so the "Google content on a non-Google map" clause isn't broken today. The reverse direction is fine either way: coordinates from another source may be drawn on a Google map, because Maps JS is built to show the customer's own data.

## 2. What Assay geocodes and how much

- **Purpose:** markers on the jobs map (`/api/jobs/map` selects rows with non-null coordinates) and the job detail map. Coordinates are also returned by `/api/jobs/search`, `/api/jobs/[id]`, Best for me (`lib/best-for-me.ts:108`) and `/api/v1/jobs`. No distance or radius filter uses them: no `radius`, `haversine` or `earth_distance` in `apps/web` or `packages`.
- **Precision needed:** city level. The input is only `city, state, country` (`geocodeAddress`, `geocoder.ts:84`) and the key is `lower(btrim(city))|state|country` (`locationKeySql`, `job-store.ts:543`). Google is asked for a city centroid and nothing finer.
- **Volume ceiling:** keyword runs every 15 minutes, capped at 100 calls (`DEFAULT_KEYWORD_GEOCODE_MAX_CALLS`, `config.ts:57`), so up to 9,600 a day. Full runs at `20 */6 * * *`, capped at 500 (`DEFAULT_GEOCODE_MAX_CALLS`), so up to 2,000 a day. G2 found Google refusing on quota about hourly, which means the sync does reach the cap.
- **Reuse:** already wide: the run memo, the 24 h process memo (20,000 entries), then stored coordinates. Every new call is a location key never seen before (or one Google failed on). City strings repeat heavily, so the number of distinct keys, not rows, sets the cost.
- **Not measured:** the production count of distinct location keys and how many a city file would match. The local integration databases hold only synthetic rows (30 distinct keys in `perf_test`), so they can't answer it. Query to run on production (read-only; exports no personal data):

  ```sql
  SELECT count(*) AS keys, sum(n) AS rows, sum(n) FILTER (WHERE has_coords) AS rows_with_coords
  FROM (SELECT lower(btrim(coalesce(location_city,'')))||'|'||lower(btrim(coalesce(location_state,'')))||'|'||lower(btrim(coalesce(location_country,''))) AS k,
               count(*) AS n, bool_or(latitude IS NOT NULL) AS has_coords
        FROM jobs GROUP BY 1) s;
  ```

  To measure the match rate, export the distinct `(city, state, country)` triples to the matcher's test harness before choosing the file size (step 1 of the plan below).

### Can a free dataset replace the API?

Yes, at city level. GeoNames (`https://download.geonames.org/export/dump/readme.txt`) is licensed **CC BY 4.0**: storage and redistribution are allowed with attribution. The files:

| File | Places | Content |
| --- | --- | --- |
| `cities15000` | about 25,000 | Population over 15,000, plus capitals |
| `cities5000` | about 50,000 | Population over 5,000 |
| `cities1000` | about 130,000 | Population over 1,000 |

Each row has the name, ASCII name, alternate names, country code, admin1 code, population and latitude/longitude. `admin1CodesASCII.txt` maps the codes to state and province names (US admin1 codes are already ISO, e.g. `CA`). `countryInfo.txt` maps country names to codes.

Matching: country by ISO2, ISO3 or name. State by admin1 code or name. City by name, ASCII name or alternate name. When several places match, take the most populous. Inputs such as "Remote" or "Greater London" fail cleanly and keep null, as Google's `ZERO_RESULTS` does today.

## 3. Alternatives with permanent storage (prices from each vendor's page, 2026-12-08)

| Option | Storage | Cost at about 300–3,000 lookups a day | Notes |
| --- | --- | --- | --- |
| **GeoNames file in the repo** | Permanent (CC BY 4.0, attribution) | $0. No network, no quota | City level only, which is all Assay asks for. A few MB of data in the image. |
| OpenCage (`opencagedata.com/pricing`) | "store data permanently", "even if you are no longer a customer" | Free trial is for testing only. X-Small is **$50/mo** for 10,000 a day (soft limit) | OSM-based (ODbL). Simplest paid API swap: one HTTP call, the same shape as `googleGeocoder`. |
| Geoapify (`geoapify.com/pricing`) | Terms (v5, 2024) do not restrict storage; data is OSM (ODbL), and OSM attribution is required | Free plan: 3,000 credits a day, production and commercial use allowed with attribution. API10 is $59/mo | Storage right is implied rather than stated. Get written confirmation before relying on it. |
| Mapbox Permanent Geocoding (`mapbox.com/pricing`) | Permanent with `permanent=true` | **$5.00 per 1,000, no free tier** (the 100,000 free are for temporary results only), about $45–450/mo | "cannot be used for distribution or sublicense", which conflicts with `/api/v1` returning coordinates. Same price as Google. |
| Self-hosted Nominatim / Photon / Pelias (OSM, ODbL) | Permanent | Infrastructure only | A planet import takes hundreds of GB and a large-memory host for a city-centroid lookup. Not worth it. |
| Public `nominatim.openstreetmap.org` | n/a | n/a | The usage policy limits scheduled jobs to 4 requests a minute and forbids systematic queries. Unsuitable. |
| Comply with Google (`geocoded_at`, expire after 30 days, re-geocode) | 30 days | Re-geocoding every distinct key monthly. At, say, 20,000 keys that is 20,000 calls a month, about $50 above the 10,000 free | Biggest change: a new `jobs` column, a reuse filter, a daily purge, and a way to re-geocode rows the sync doesn't rewrite (unchanged rows never reach the INSERT). The `/api/v1` redistribution issue remains. |

ODbL note for the OSM-based APIs: drawing the points on a map is a "Produced Work" and needs only "© OpenStreetMap contributors". Coordinates returned by `/api/v1` could count as a public derivative database. GeoNames under CC BY avoids that question.

## 4. Recommendation and how it fits C5

**Option: a GeoNames geocoder for the sync and the admin backfill; Google stays only for the map display.**

It is the smallest change because `RunGeocoder` already takes the lookup as an injected `GeocodeFn` (`geocoder.ts:37`, wired at `packages/triggers/src/ingest/index.ts:61` as `googleGeocoderFromEnv()`). The memo, stored-coordinate reuse, caps and counters stay as they are.

Files:
- **New:** `packages/triggers/src/ingest/gazetteer.ts`. It loads a trimmed GeoNames file (name, ASCII name, alternate names, admin1, ISO2, lat/lng, population) once per process and exports `gazetteerGeocoder(): GeocodeFn`, which maps "no match" to `zero_results`. It never returns `quota` or `denied`.
- **New:** the data file under `packages/triggers/data/` (the trimmed `cities5000` plus admin1 and country names, gzipped, about 1–3 MB), with a `scripts/` generator that writes the GeoNames version and download date into the file header.
  - Risk: Next's standalone output must ship the file. Use `outputFileTracingIncludes`, or embed the data as a module. Check it in the Docker build.
- **`packages/triggers/src/ingest/index.ts:61`:** `geocode: gazetteerGeocoder()`. Choose one: drop `googleGeocoderFromEnv`, or keep it behind an off-by-default setting for an owner who accepts the exposure. Recommended: drop it.
- **`geocoder.ts`:** comment and naming updates. `GeoNames` replaces "Google" in the log lines. The caps can stay, since they now bound CPU, not money.
- **`apps/web/app/api/admin/geocode/route.ts`:** use the gazetteer, and allow larger batches because there is no API cost. It becomes the backfill.
- **Backfill (in the release, run by the owner):** first overwrite coordinates for every row whose key matches the file, then null `latitude/longitude` on rows whose coordinates still came from Google. Overwrite first so the map never goes empty. Batch the UPDATEs by id (`.claude/rules/database.md`).
- **Attribution:** "Contains data from GeoNames (geonames.org), CC BY 4.0" on the docs credits page (or `apps/docs/.../google-maps.mdx`), and next to the data file.
- **`docs/upstream-review/deviations.md`:** add a row, because upstream geocodes with Google.
- **`.claude/rules/jobs-sync.md`:** the invariant "the sync never sends a location to Google; coordinates come from the bundled gazetteer", with its test.
- **Tests:**
  - `gazetteer.test.ts`: the US state code and the name both match; the most populous place wins; country by ISO2, ISO3 or name; "Remote" gives null; ASCII and accented names both match.
  - A `geocoder.test.ts` case with the gazetteer injected.
  - A guard test that `ingest/index.ts` wires no Google geocoder.
  - `apps/web` tests for the admin route.

**Effect on C5 and G3:**
- **C5 (pause until midnight PT) is no longer needed.** Its whole purpose is to stop hammering an exhausted Google quota, and the sync no longer calls Google. Replace C5 with the task above.
- **The C5 summary field may still be worth keeping:** `geocodeStopped` in the run summary (`run-sync.ts:653`), which reports `cap`/`disabled`. It is optional.
- **G3 stops blocking v0.3.16.** It's still worth setting a small requests-per-day cap in Google Cloud for the key, since `/api/geocode` stays callable.

**If the owner would rather not do this now:** ship C5 as planned with the G3 cap, and record the 30-day exposure as accepted. That still leaves stored coordinates past day 30 and `/api/v1` returning them.

## Unresolved questions

1. Gazetteer size: `cities5000` or `cities1000`? Recommended: measure the match rate on the production key export, then take the smallest file that is within about 2 points of the largest.
2. Fallback for unmatched keys: none, or a paid permanent API (OpenCage X-Small)? Recommended: none at first; decide after measuring.
3. Delete `/api/geocode` (no callers found)? Recommended: yes, in the same release, or rate-cap it in Google Cloud.
4. Keep Google as an off-by-default sync option? Recommended: no.

## Match rate (measured 2026-12-08)

Answers unresolved question 1. The input was an export of the distinct `(city, state, country)` triples in production `jobs`, with row counts and whether any row has coordinates: 5,833 keys, 50,712 rows, 29,357 rows with coordinates. The matcher is a throwaway prototype of the one in §4. The GeoNames files were downloaded on 2026-12-08.

Matcher as measured:
- **Country:** ISO2, ISO3 or the `countryInfo.txt` name, plus aliases such as "USA", "United States of America", "UK", "England", "Türkiye", "Hong Kong SAR China", "Russia" and "Netherlands". `countryInfo.txt` calls it "The Netherlands", so a test needs that case. A city field that is only a country name (for example "Finland | | Finland") counts as country-only.
- **State:** admin1 code or name. Canadian postal abbreviations ("ON", "QC") need a small map, because GeoNames codes Canada's provinces as numbers.
- **City:** name, ASCII name or alternate name, compared case- and accent-insensitively. When several places match, the most populous wins. With no country, the state (if there is one) filters candidates in every country.
- **No match:** empty keys and "Remote", "Anywhere" or "Worldwide".

All percentages below are shares of rows (keys weighted by job count).

| File | Keys matched | Rows matched | City level | Country only | Rows with coordinates today that keep them | Data file, gzipped (all alt names / Latin-only / none) |
| --- | --- | --- | --- | --- | --- | --- |
| `cities15000` | 3,022 | 72.4% | 43.1% | 29.3% | 93.8% | 2.5 / 1.4 / 0.6 MB |
| `cities5000` | 3,463 | 73.7% | 44.4% | 29.3% | 94.2% | 4.2 / 2.5 / 1.3 MB |
| `cities1000` | 3,731 | 74.5% | 45.2% | 29.3% | 94.4% | 7.7 / 5.1 / 2.9 MB |

The size is for the trimmed fields: name, the normalized and deduplicated match keys, ISO2, admin1, latitude, longitude and population.

- **Out of reach for any file: 15.8% of rows.** 14.5% have an empty key and 1.3% are remote. `cities5000` matches 87.5% of the rows that name a place.
- **Country only: 149 keys, 29.3% of rows.** 97% of those rows have coordinates today, so Google already returns a country centroid for them. A country point is acceptable, since it is what the map shows now. GeoNames `countryInfo.txt` has no coordinates, though, so the data file needs about 250 country points: a centroid table, or the capital from the city file. Without them the map loses 49% of the rows it shows today.
- **State only:** 63 keys and 0.7% of rows. They stay unmatched, because GeoNames admin1 has no coordinates. Google has coordinates for 188 of these rows today.
- **Alternate names matter:** dropping them costs 5.6 points with `cities5000` (44.4% falls to 38.8% city level). Keeping only Latin-script names costs 1.2 points. "Москва" alone is 0.8 points.
- **Two cheap parser rules add points with any file:**
  - Parsing the ATS form `US, WA; Seattle` (`CC, ST; City`): +0.7 points.
  - Retrying the part before a comma: +0.9 points.

**Recommendation: `cities5000` with all alternate names (4.2 MB gzipped).** Rule: take the smaller file unless a larger one matches at least 2 points more rows.
- `cities5000` over `cities15000`: +1.3 points.
- `cities1000` over `cities5000`: +0.8 points.
- `cities1000` over `cities15000`: +2.1 points, so `cities15000` is out.

If the image size matters more than 1.2 points, use Latin-only alternate names (2.5 MB).

### Top 25 unmatched keys (`cities5000`)

Format: `city | state | country`, then rows.

| # | Key | Rows | Likely reason |
| --- | --- | --- | --- |
| 1 | (empty) | 7,362 | No location from the source |
| 2 | Remote | 454 | Remote |
| 3 | US Only | 115 | Country phrase in the city field |
| 4 | US, WA; Seattle \| \| United States | 98 | ATS form `CC, ST; City` (parser rule) |
| 5 | Anywhere in the World | 88 | Remote |
| 6 | EMEA | 70 | Region |
| 7 | Europe | 66 | Region |
| 8 | Bangalore Urban | 49 | District (admin2) name |
| 9 | Annapolis Junction \| MD | 46 | Small unincorporated place, not in any city file |
| 10 | Uttara \| \| Bangladesh | 42 | Neighbourhood of Dhaka |
| 11 | New York City Metropolitan Area | 41 | Metro area |
| 12 | \| CA \| United States | 37 | State only |
| 13 | San Francisco Bay Area | 34 | Region |
| 14 | US, CA; Santa Clara \| \| United States | 32 | ATS form |
| 15 | Canada \| \| United States | 32 | Country in the city field, conflicting country |
| 16 | Maharashtra \| \| INDIA | 30 | State name in the city field |
| 17 | IN, KA, Bengaluru \| \| India | 29 | ATS form, comma variant |
| 18 | Banani \| \| Bangladesh | 28 | Neighbourhood of Dhaka |
| 19 | \| TX \| United States | 27 | State only |
| 20 | EMEA, LATAM, Canada \| \| United States | 27 | List of regions |
| 21 | Anywhere | 26 | Remote |
| 22 | US, NY; New York \| \| United States | 25 | ATS form |
| 23 | US, TX; Austin \| \| United States | 25 | ATS form |
| 24 | US, WA; Bellevue \| \| United States | 24 | ATS form |
| 25 | \| MD \| United States | 22 | State only |

The tail beyond these is mostly the same kinds: neighbourhoods (Gulshan, Nanakramguda), office or campus names ("Cairo - ETIC", "Gera Commerzone SEZ"), and lists of several cities separated by ";". Typos and non-English spellings are rare among the unmatched keys, because the alternate names cover most spellings.
