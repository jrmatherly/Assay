# Best for me speed: research scripts (2026-12-08)

Evidence for `docs/superpowers/plans/completed/2026-12-08-best-for-me-speed.md`. Everything here runs against the local test Postgres (container `assay-it-pg`) on a scratch copy of `perf_test`:

```bash
docker exec assay-it-pg psql -U postgres -c "create database perf_v317 template perf_test"
```

## Files

| File | What it does |
| --- | --- |
| `bench.sh <db> <sqlfile> [runs]` | Runs a SQL file `runs` times (default 7) in one psql session and prints the median, min and max time. The SQL file must end with `;`. |
| `location-regex.sql` | v0.3.16's location term: the per-row `~*` regex, summed over every job. |
| `location-tsvector.sql` | The planned term: a left join on a probe of `jobs_location_search_idx`. Needs the index (below). |
| `semantics-alnum.sql` | The same with `[^[:alnum:]]+`, the rejected first version. |
| `location-array.sql` | The rejected word-array variant. Needs its own `text[]` GIN index (`regexp_split_to_array(lower(...), '[^[:alnum:]]+')`). |
| `semantics.sql` | With the final separator class (ASCII non-alphanumerics plus common non-ASCII spaces and punctuation): compares today's regex with the planned expression for 600 probe parts against every row of `prod_loc`, and lists the pairs only one of them matches. |

The planned index:

```sql
create index jobs_location_search_idx on jobs using gin (to_tsvector('simple', regexp_replace(
  coalesce(location_city, '') || ' ' || coalesce(location_state, '') || ' ' || coalesce(location_country, ''),
  '[\x01-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f\u00a0\u00ab\u00bb\u00b7\u2000-\u206f\u3000-\u3004\u3008-\u3020\u3030\u303d-\u303f]+', ' ', 'g')));
```

`prod_loc` (`city text, state text, country text, n int`) is loaded from a read-only export of production's distinct location triples (`select location_city, location_state, location_country, count(*) from jobs group by 1,2,3`). The export is production data, so it is kept outside this repository; ask home-cluster for a fresh one.

## Results

Location term alone, 48,000 local jobs, 9 runs: regex 107 ms, tsvector index 26 ms, word array 54 ms; all three sum to 157,560.

Whole Best for me query (production's v0.3.16 SQL with the owner's profile, run locally, 9 runs): 135 ms → 94 ms with both planned changes, the 20 rows identical.

Semantics on production's 6,634 location triples (58,095 jobs), 600 parts. Under `en_US.utf8`: 0 job-part pairs only the regex matches, 94 only the new expression matches (punctuation variants such as `St Louis` / `St. Louis`). Under `C` (production's locale; a database made with `create database locale_c template template0 locale 'C' encoding 'UTF8'`): the ASCII class loses 49 pairs, all false matches today's regex makes because `é` counts as a word break (`AL` in `Montréal`), and gains 88; `[^[:alnum:]]+` loses 528.

## Postgres parser notes

Without the `regexp_replace`, `to_tsvector('simple', ...)` reads `Atlanta/Remote` as one file-path token and `St.Louis` as one host token, so `atlanta` and `louis` would no longer match. `concat_ws` can't be used in an index expression (it is stable, not immutable), so the fields are joined with `||`.
