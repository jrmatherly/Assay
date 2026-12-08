# GeoNames gazetteer

`gazetteer.json.gz` is the place list the job sync geocodes from (`packages/triggers/src/ingest/gazetteer.ts`), so no job location is sent to Google.

Contains data from GeoNames (geonames.org), CC BY 4.0.

## Source

GeoNames, <https://www.geonames.org/>, from the daily dumps at <https://download.geonames.org/export/dump/>:

| File | What the gazetteer keeps |
| --- | --- |
| `cities5000.zip` | Every place with more than 5,000 people: latitude, longitude, country, admin1 code, and its name, ASCII name and Latin-script alternate names, normalised, most populous first |
| `admin1CodesASCII.txt` | State and province codes and names |
| `countryInfo.txt` | ISO2 and ISO3 codes and country names |
| `shapes_simplified_low.json.zip` | Country outlines, reduced to one point per country: the centroid of its largest polygon, moved inside it when it falls outside |

The file's header records each file's `Last-Modified` date (GeoNames dumps have no version number) and the download date.

## Licence

GeoNames data is licensed under [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/). The attribution line above must stay with the file and on the docs site's Google Maps page. The file is a trimmed adaptation of the GeoNames data.

## Regenerate

From the repository root, with network access and `unzip` on the PATH:

```bash
pnpm --filter @ever-hust/triggers build-gazetteer
```

`--cache <dir>` keeps the downloads in `<dir>` and reuses them on the next run. Then run `pnpm test packages/triggers/src/ingest` and commit the new file. After a refresh, the coordinate backfill (`POST /api/cron/backfill-coordinates`, `docs/internal/CRON_ENDPOINTS.md`) updates stored jobs to it.
