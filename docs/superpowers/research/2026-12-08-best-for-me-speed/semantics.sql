drop table if exists probe; 
create table probe as
select part, sum(n) as weight from (
  select trim(city) part, n from prod_loc union all select trim(state), n from prod_loc union all select trim(country), n from prod_loc
  union all select unnest(array['US','USA','United States','UK','GB','United Kingdom','Atlanta','GA','Remote','Washington D.C.','New York','São Paulo','St. Louis','東京','Zürich','Köln','Montréal']), 1
) x where length(part) >= 2 group by part order by 2 desc limit 600;
drop table if exists cmp;
create table cmp as
select p.part, l.city, l.state, l.country, l.n,
  concat_ws(', ', l.city, l.state, l.country) ~* ('(^|[^[:alnum:]])' || regexp_replace(p.part, '([.*+?^${}()|\[\]\\])', '\\\1', 'g') || '($|[^[:alnum:]])') as rx,
  coalesce(numnode(phraseto_tsquery('simple', regexp_replace(p.part, '[\x01-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f\u00a0\u00ab\u00bb\u00b7\u2000-\u206f\u3000-\u3004\u3008-\u3020\u3030\u303d-\u303f]+', ' ', 'g'))) > 0
    and to_tsvector('simple', regexp_replace(coalesce(l.city,'') || ' ' || coalesce(l.state,'') || ' ' || coalesce(l.country,''), '[\x01-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f\u00a0\u00ab\u00bb\u00b7\u2000-\u206f\u3000-\u3004\u3008-\u3020\u3030\u303d-\u303f]+', ' ', 'g')) @@ phraseto_tsquery('simple', regexp_replace(p.part, '[\x01-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f\u00a0\u00ab\u00bb\u00b7\u2000-\u206f\u3000-\u3004\u3008-\u3020\u3030\u303d-\u303f]+', ' ', 'g')), false) as ts
from probe p cross join prod_loc l;
select count(distinct part) probes, sum(n) filter (where rx) rx_jobs, sum(n) filter (where ts) ts_jobs, sum(n) filter (where rx and not ts) rx_only, sum(n) filter (where ts and not rx) ts_only from cmp;
select 'rx_only' kind, part, concat_ws(' | ', city, state, country) loc, n from cmp where rx and not ts order by n desc limit 25;
select 'ts_only' kind, part, concat_ws(' | ', city, state, country) loc, n from cmp where ts and not rx order by n desc limit 25;
