# Read-only production checks requested 2026-12-08 by the Assay session

Run each inside: BEGIN READ ONLY; SET LOCAL statement_timeout = '120s'; ... ROLLBACK;  (standby replica if available). SELECTs only.

-- 1. Entities per site: titles, company names, descriptions; escaped tags in descriptions; last seen
SELECT site,
       count(*)                                                                                        AS jobs,
       count(*) FILTER (WHERE title        ~  '&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,31});') AS title_ent,
       count(*) FILTER (WHERE company_name ~  '&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,31});') AS company_ent,
       count(*) FILTER (WHERE description  ~  '&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,31});') AS desc_ent,
       count(*) FILTER (WHERE description  ~* '&lt;/?(p|div|li|ul|ol|br|strong|b|em|a|h[1-6])\b')          AS desc_escaped_tags,
       count(*) FILTER (WHERE title ~ '&amp;(amp|lt|gt|quot|apos|#)')                                     AS title_double,
       max(updated_at)                                                                                 AS last_seen
FROM jobs
GROUP BY site
HAVING count(*) FILTER (WHERE title ~ '&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,31});'
                           OR company_name ~ '&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,31});'
                           OR description ~* '&lt;/?(p|div|li|ul|ol|br|strong|b|em|a|h[1-6])\b') > 0
ORDER BY title_ent DESC, company_ent DESC;

-- 2. Which entities appear in titles and company names
SELECT m[1] AS entity, count(*) AS hits
FROM jobs, regexp_matches(title || ' ' || coalesce(company_name, ''),
                          '(&(?:#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,31});)', 'g') AS m
GROUP BY 1 ORDER BY 2 DESC LIMIT 30;

-- 2b. Twenty samples
SELECT site, external_id, title, company_name FROM jobs
WHERE title ~ '&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,31});'
ORDER BY random() LIMIT 20;

-- 3. Industry by site
SELECT site, count(*) AS jobs, count(company_industry) AS with_industry, max(updated_at) AS last_seen
FROM jobs GROUP BY site HAVING count(company_industry) > 0 ORDER BY with_industry DESC;

-- 4. Work mode by site, last 30 days posted, live vs unseen
SELECT site,
       count(*)                                                                  AS jobs,
       count(*) FILTER (WHERE coalesce(work_mode, 'unknown') = 'unknown')        AS not_stated,
       count(*) FILTER (WHERE coalesce(work_mode, 'unknown') = 'unknown'
                          AND coalesce(length(description), 0) < 200)            AS not_stated_short_desc,
       count(*) FILTER (WHERE work_mode = 'remote')                              AS remote,
       count(*) FILTER (WHERE work_mode = 'hybrid')                              AS hybrid,
       count(*) FILTER (WHERE work_mode = 'onsite')                              AS onsite,
       count(*) FILTER (WHERE updated_at < now() - interval '14 days')           AS unseen_14d
FROM jobs
WHERE date_posted > now() - interval '30 days'
GROUP BY site ORDER BY not_stated DESC LIMIT 40;

-- 5. Rows not seen for 14 days, by site, with references that would block a delete
SELECT j.site,
       count(*)                                                                       AS unseen_rows,
       max(j.updated_at)                                                              AS last_seen,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM applications a    WHERE a.job_id = j.id)) AS applied,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM user_jobs u       WHERE u.job_id = j.id)) AS user_jobs,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM evaluations e     WHERE e.job_id = j.id)) AS evaluated,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM agent_instances g WHERE g.job_id = j.id)) AS agents,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_messages m  WHERE m.job_id = j.id)) AS emails
FROM jobs j
WHERE j.updated_at < now() - interval '14 days'
GROUP BY j.site ORDER BY unseen_rows DESC;

-- 6. Side-table gap the scheduled fill would close
SELECT count(*) AS jobs_without_side_row
FROM jobs j WHERE NOT EXISTS (SELECT 1 FROM job_search_terms t WHERE t.id = j.id);

-- 7. Expired jobs (Best for me exclusion)
select count(*) total,
       count(*) filter (where expires_at is not null) has_expiry,
       count(*) filter (where expires_at < now()) expired_by_date,
       count(*) filter (where liveness = 'expired') expired_by_liveness
from jobs;
select count(*) evaluated_and_expired from evaluations e join jobs j on j.id = e.job_id
where j.liveness = 'expired' or j.expires_at < now();

-- 8. Stored country spellings (location alias list)
select location_country, count(*) from jobs group by 1 order by 2 desc limit 40;

Not SQL: in the assay web pod logs (last 24-48 h), list timestamps of 'Google answered OVER_QUERY_LIMIT' (or similar geocoder pause lines) to see whether the pause repeats about hourly.

-- 9. Skill spellings in listed skills (synonym list), added after the first request
select s.skill, count(*) from jobs j, jsonb_array_elements_text(j.skills) s(skill)
where j.skills is not null and jsonb_typeof(j.skills) = 'array'
group by 1 order by 2 desc limit 300;

## Second round (2026-12-08, for the open decisions R14-R18)

-- 10. Description length by site, jobs written in the last 30 days (evaluation slice decision)
select site,
       count(*) filter (where coalesce(length(description), 0) >= 200) as with_desc,
       count(*) filter (where length(description) > 3000)  as over_3000,
       count(*) filter (where length(description) > 6000)  as over_6000,
       count(*) filter (where length(description) > 20000) as over_20000,
       percentile_cont(0.5) within group (order by length(description)) filter (where coalesce(length(description), 0) >= 200) as p50,
       percentile_cont(0.9) within group (order by length(description)) filter (where coalesce(length(description), 0) >= 200) as p90
from jobs
where updated_at > now() - interval '30 days'
group by rollup (site)
order by with_desc desc nulls last
limit 30;

-- 11. Jobs whose terms hold "react" only because of "React Native" (tokenizer decision; regex approximation)
select count(*) filter (where t.terms @> array['react']) as react_terms,
       count(*) filter (where t.terms @> array['react native']
                          and coalesce(j.title, '') || ' ' || coalesce(j.description, '') || ' ' || coalesce(j.skills::text, '')
                              !~* '\mreact\M(?!\s*[-_]?\s*native)') as react_native_only
from job_search_terms t join jobs j on j.id = t.id
where t.terms @> array['react'];

-- 12. Location keys (geocoder decision)
select count(*) as keys, sum(n) as rows, sum(n) filter (where has_coords) as rows_with_coords
from (select lower(btrim(coalesce(location_city,'')))||'|'||lower(btrim(coalesce(location_state,'')))||'|'||lower(btrim(coalesce(location_country,''))) as k,
             count(*) as n, bool_or(latitude is not null) as has_coords
      from jobs group by 1) s;

-- 13. Export (not for the chat): distinct location triples with counts, for the GeoNames match-rate test.
-- Write as TSV to private/research-2026-12-08/location-keys.tsv (job-posting locations only, no user data).
\copy (select location_city, location_state, location_country, count(*) as n, bool_or(latitude is not null) as has_coords from jobs group by 1,2,3 order by n desc) to 'location-keys.tsv' with (format csv, delimiter E'\t', header)
