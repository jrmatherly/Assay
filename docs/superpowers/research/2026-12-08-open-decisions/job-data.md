# Job-data quality: findings and recommendations (2026-12-08)

Read-only research over Assay `develop` at `258821d` and Trommel's working tree (plan 8 state as of 2026-12-08). No production access: every production count below is either quoted from a dated record or is a query for the operator to run (section 6).

## Summary

| # | Item | Verdict | Where to fix |
| --- | --- | --- | --- |
| 1 | HTML entities in titles | Confirmed cause: 44 RSS plugins copy a regex `extractTag` that never decodes the plain (non-CDATA) text. JSON plugins pass the API's text through unchanged. | Both: Assay decodes `title`/`company_name` in `mapJobToDb` (fixes every source and old Trommel now); Trommel decodes in `normalizeJobPost` (one pass for all plugins). Descriptions: no change. |
| 2 | Industry on 2.4% of jobs | Of the 111 keyword-sync plugins, 4 set it: LinkedIn (refused), Indeed (Cloudflare), Jobicy, BDJobs. Nothing ranks or filters on it. | Keep the column and its display. Spend nothing to improve it. |
| 3 | Work mode 72% "not stated" | Remote-only boards already send `isRemote: true`. The cheapest gain comes from 0.7.0 (Dice and BuiltIn structured mode, full descriptions for 4 boards) plus deleting LinkedIn's 4,323 dead rows. | Assay: delete refused rows, measure per site. Trommel: small per-plugin mappings only where the SQL shows volume. |
| 4a | Schedule the fill | The one-off fill ran (48,649 rows, `remaining: 0`). Nothing re-runs it. | A daily Trigger schedule, the pattern `cleanup.ts` uses. |
| 4b | Stale rows | `computeFreshness` never reads last-seen, so dead rows show "Fresh". | A `not_seen` caution badge after 14 days unseen; a one-off delete of refused-source rows (operator-approved). |
| 4c | 217 SmartRecruiters robots lines | Already safe: `robots_disallowed` warns, and `ok` ignores problem sources. | Docs line only. |
| 4d | `linkedinFetchDescription` / `detail-all` | Assay complies: `BASE_INPUT` sets neither, and the route schema can't pass them. | A pinning test. |
| 4e | 3,000 vs 20,000 description chars | Confirmed. The deterministic "skills the description mentions" line also reads only 3,000. | Compute that line from the full description; keep the 3,000-char prompt slice. |

## 1. HTML-escaped titles

### Where titles enter Assay

- `packages/triggers/src/map-job.ts:24-25`: `title: dto.title`, `companyName: dto.companyName ?? null`, both raw. `companyIndustry` (`:52`), `department`, `team` are also raw.
- `packages/triggers/src/ingest/job-store.ts:175-201`: `title` (`:177`) and `company_name` (`:178`) are in `CONTENT_COLUMNS`. They are **not** guarded (`GUARDED_COLUMNS`, `:215-222`, is the description, its flag, skills, work_mode, is_remote and job_level). So once the incoming title is decoded, `contentChanged` (`:358-387`) sees a difference, the upsert rewrites the row once, and the ingestor rewrites its `job_search_terms` row (the upsert returns it). The description guard does not block a title fix.
- Rendering: titles are React text, so `&amp;` shows literally. Descriptions go through `apps/web/components/jobs/job-description.tsx:20-29` (react-markdown + rehype-raw + rehype-sanitize), which decodes entities on display. Search terms already blank description entities (`packages/utils/src/skill-terms.ts:21,93-95`), but the title gets no such treatment, so `R&amp;D` adds the search word `amp`.
- Assay has no entity decoder (no `he`/`entities`/`html-entities` dependency, no helper).

### Where Trommel builds titles

- Every job, JSON and NDJSON alike, goes through one normalize pass: `apps/api/src/jobs/jobs.service.ts:1301-1303` → `normalizeJobPost` (`packages/common/src/utils/job-post-normalize.ts:125`). It trims and collapses whitespace in `title`/`companyName` (`COLLAPSE_KEYS`, `:110`) but does not decode entities. `dedupKey` is computed later, in `aggregateRaw` (`jobs.controller.ts:870`), from the normalized title.
- Shared decoder: `decodeHtmlEntities` (`packages/common/src/utils/html-utils.ts:28-37`). It knows a 17-entity table plus numeric references. Two flaws: it is multi-pass, so `&amp;lt;` becomes `<` (fine for a title, wrong in general), and it misses named entities such as `&eacute;`, `&reg;`, `&trade;` and `&#8217;`-style curly quotes (the numeric ones are handled). It is used only by `htmlToPlainText` and `job-exclusion.ts:247`, never on titles.
- **Root cause (confirmed by reading the code):** 45 plugins carry a private regex `extractTag` for RSS/XML. 44 return the plain-text branch raw (example: `source-weworkremotely/src/weworkremotely.service.ts:125-139`, then `:167-172` splits "Company: Title" from that raw text, so both fields keep `&amp;`). In XML, a `&` in a non-CDATA `<title>` is *always* `&amp;`, so every such title with an ampersand arrives escaped. The 44: academiccareers, androidjobs, ats-reachmee, ats-talentsoft, berlinstartupjobs, clojurejobs, conservationjobs, coroflot, crunchboard, cryptocurrencyjobs, cryptojobslist, devitjobs, devopsjobs, djinni, drupaljobs, ecojobs, elixirjobs, eurojobs, fossjobs, germantechjobs, golangjobs, greenjobsboard, guardianjobs, hasjob, higheredjobs, icrunchdata, iosdevjobs, jobindex, jobsacuk, jobsinjapan, jobspresso, larajobs, opensourcedesignjobs, pyjobs, pythonjobs, railsjobs, realworkfromanywhere, remotefirstjobs, swissdevjobs, undpjobs, virtualvocations, vuejobs, weworkremotely, wordpressjobs.
- JSON-API plugins pass `raw.title` straight through (jooble `jooble.service.ts:205`, careerjet `:174`, adzuna `:212`, himalayas `:142`, arbeitnow `:159`, workingnomads `:130`, web3career `:147`). Whether those APIs send entities is a production question; the per-site SQL answers it.
- RSS descriptions that are not in CDATA arrive as `&lt;p&gt;…`. `markdownConverter` decodes them once, so the stored Markdown may contain literal `<p>` text, which rehype-raw then renders as HTML (sanitized). SQL query 1 counts `desc_escaped_tags` to check this.

### Recommendation

1. **Assay, now (no Trommel dependency):** a `decodeHtmlEntities(text)` helper in `@ever-hust/utils`. Make it single-pass: one regex `&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]{1,31});` with a lookup, leaving unknown names untouched, then a second pass only when the first produced `&amp;`-style text (titles in production are sometimes double-escaped; SQL query 2 counts `&amp;amp;`). Apply it in `mapJobToDb` to `title`, `companyName`, `companyIndustry`, `department`, `team`, and the location city, state and country. **Not** to `description` or `companyDescription`: Markdown already decodes on render, and decoding there could turn `&lt;script&gt;` text into markup that only the sanitizer stops. The work-mode title rule (`work-mode.ts:70-74`) then also sees decoded text.
   - Tests: `packages/triggers/src/map-job.test.ts` (`R&amp;D Engineer` → `R&D Engineer`, `Marks &amp; Spencer`, `&amp;amp;` → `&`, an unknown `&foo;` kept, description untouched), a `packages/utils/src/html-entities.test.ts` for the helper, and one `job-store.integration.test.ts` case: a stored escaped title is rewritten once on the next sync, and its side row is rewritten too.
2. **Trommel, the proper source fix:** decode inside `normalizeJobPost` for `COLLAPSE_KEYS` and `LOCATION_COLLAPSE_KEYS` (plus `companyIndustry`, `department`, `team`), with a single-pass decoder. Either use `decodeHTML` from `entities` (already installed at 4.5.0 through cheerio; it would need to become a direct dependency of `@ever-jobs/common`) or fix `decodeHtmlEntities` to a one-pass callback. One place covers all 1,970 plugins, so none of the 44 `extractTag` copies need changing. Side effect: `dedupKey` changes once for affected jobs, which Assay already treats as a change (`job-store.ts:385`). It also starts merging an RSS copy with the same posting from another source: wanted. Test: `packages/common/__tests__/job-post-normalize.spec.ts`. This is a Trommel spec; hand it to the Trommel session.
3. **Existing rows:** rows a sync sees again are fixed by (1) on their next sighting, with no backfill needed. Rows never seen again (the refused sources, about 8,102) are slated for deletion (4b). If query 1 shows a meaningful count of affected rows **outside** refused sources that stopped appearing, run a one-off backfill **through code, not SQL**, because SQL `replace()` covers only the entities you list. Shape it like `runBackfillWorkMode`: select the ids whose title or company matches the entity regex, decode them in TypeScript, UPDATE `title`/`company_name` only, then rewrite those jobs' `job_search_terms` rows (delete them, then call `POST /api/cron/fill-search-terms`, which fills missing rows and flushes the GIN pending list). Writing to production is an operator decision.

## 2. Industry

- Trommel plugins that set `companyIndustry`: `source-linkedin`, `source-indeed` (`indeed.service.ts:213,261`), `source-jobicy`, `source-bdjobs` (`bdjobs.parse.ts:629`), `source-ats-wttj` (`wttj.service.ts:681`), and nothing else among about 1,970. Of the 111 keyword-sync plugins (categories job-board, niche, regional, remote, government, freelance), only LinkedIn (refused on robots.txt), Indeed (Cloudflare-blocked), Jobicy and BDJobs set it. So new rows get industry almost only from Jobicy and BDJobs, and the 2.4% is likely mostly old LinkedIn/Indeed rows (query 3 confirms).
- Assay readers: display only (job page `jobs/[id]/page.tsx:543`, favorites, companies page, v1 API) and the evaluation prompt line `Company: X (industry)` (`packages/ai/src/tools/evaluate-job.ts:216`) plus deal-breaker evidence text (`:144`). Ranking, Best for me, search and alerts ignore it. `user_alerts.criteria.industries` (`packages/db/src/schema/user-alerts.ts:33`) is accepted but never read by `packages/triggers/src/work/job-alerts.ts`: a dead field.
- **Recommendation: keep, invest nothing.** The column costs nothing, and the evaluation model reads the description anyway. Getting industry per company would mean a company-enrichment source, not a scraper fix. Optional cleanup: drop `criteria.industries` from the alert UI and schema, or document it as unused.

## 3. Work mode coverage

- Assay inference already exists and is deliberately narrow (`packages/triggers/src/work-mode.ts:67-84`): Ever Jobs' `workFromHomeType`, then `isRemote: true`, then the title and location words, then strong description phrases. The plan's research found 60% of recent jobs honestly not stated and 8,033 recent jobs with descriptions under 200 characters (LinkedIn 3,341 with none). So the gap is mostly *missing text*, not missing rules.
- The work-mode plan's "Later (cross-repo)" (`docs/superpowers/plans/completed/2026-12-07-work-mode.md:331-334`):
  - LinkedIn `f_WT` tagging is **moot**: production refuses LinkedIn on robots.txt (Trommel F3, F13), so no new LinkedIn rows arrive.
  - ATS `workplaceType` → `"Hybrid"`/`"On Site"`: those plugins reach Assay only through the full sync, which is off (`JOBS_SYNC_FULL_ENABLED`), so **no gain today**.
- Remote-only boards already send `isRemote: true` (himalayas, jobicy, jobspresso, nodesk, realworkfromanywhere, remotefirstjobs, remoteok, remotive, virtualvocations, weworkremotely, workingnomads; 4dayweek and arbeitnow from their own field). So the "not stated" share comes from general boards.
- Keyword-sync plugins that already send `workFromHomeType`: bayt, bdjobs, builtin, dice, glassdoor, google, indeed, internshala, jobsbylevel, linkedin, naukri, simplifyjobs, solidjobs, wellfound, ziprecruiter.
- **Cheapest gains, in order:**
  1. **Delete LinkedIn's 4,323 refused rows** (4b). They have no description and no mode and never refresh, so they inflate "not stated" in every 30-day window until about 12-19. No code needed, only an operator-approved delete.
  2. **Trommel 0.7.0 (already built, waiting on Phase I):** Dice `workplaceTypes` → `workFromHomeType` (Spec 10018), BuiltIn's work-mode label (Spec 10016), and full descriptions for Dice, Wellfound, SimplifyJobs and JobsByLevel, which Assay's description rules then read. Measure with query 4 before and a week after (it fits Q-157's snapshot).
  3. **Small per-plugin mappings, only where query 4 shows volume:** joinrise (`raw.type`/`descriptionBreakdown.workModel`, `joinrise.service.ts:135`, but robots.txt is currently unreachable), infojobs (`telpiOfferType`, `infojobs.service.ts:162-164`), dribbble (`workplace_type`, `dribbble.service.ts:113`). Each is a few lines that emit `workFromHomeType` alongside the existing `isRemote` fold. Low priority: all three are small or non-US.
- No Assay rule change recommended. The plan's precision research rejected looser text rules.

## 4. Trommel plan 8, Phase H items that are Assay's decisions

Source: `trommel/docs/plans/2026-12-07-plan-8-descriptions-and-skills.md:179-192` (items 2-6) and D1a (`:20`); findings F3, F11, F14, F17, F21 in `trommel/docs/plans/2026-12-07-description-skills-findings.md`.

### (a) Schedule the fill: item 2, F11

- "The fill" is `POST /api/cron/fill-search-terms` → `runFillSearchTerms` (`packages/triggers/src/work/fill-search-terms.ts`; route `apps/web/app/api/cron/fill-search-terms/route.ts:14`). It writes `job_search_terms` rows for jobs that have none and prunes orphans.
- Done once: 48,649 rows, `remaining: 0` (`docs/superpowers/plans/completed/2026-12-07-skill-matching.md:246`). It is not in `CRON_ENDPOINTS` (`packages/triggers/src/cron-endpoints.ts:6-14`) and has no schedule. `docs/internal/CRON_ENDPOINTS.md:29` says "called by hand".
- Why schedule it: the ingestor's `writeSearchTerms` failure "is reported but never fails or repeats the job write" (`.claude/rules/jobs-sync.md:43`), so a failed side write leaves a job missing from the skills lookup until its content changes, which may be never. A daily fill closes that gap. It is idempotent, and cheap when nothing is missing.
- **Recommendation:** add `fillSearchTerms: "/api/cron/fill-search-terms"` to `CRON_ENDPOINTS` and a timeout to `CRON_TIMEOUTS_MS`, plus `packages/triggers/src/fill-search-terms.ts` shaped like `cleanup.ts`: a `task` plus `schedules.task` with cron `30 3 * * *`, after the 03:00 cleanup, gated by `runsOnTrigger()`. Note: a scheduled fill that leaves `remaining > 0` (over its 240 s budget) needs no retry, because tomorrow continues it. Under `SCHEDULER=cron` it would need a CronJob; add one only if production runs that way (it is home-cluster's call). Update `CRON_ENDPOINTS.md:29` and the rule line.
- Tests: `packages/triggers/src/tasks.test.ts` (the task calls the endpoint), `apps/web/lib/__tests__/cron-routes.test.ts` (every `CRON_ENDPOINTS` path has a route, already enforced), and `packages/triggers/src/work/index.test.ts` if the export list is pinned.

### (b) Badge or hide rows not refreshed for 14 days; delete the refused sources' rows once: item 3, D1a, F14

- Confirmed: `apps/web/lib/freshness.ts:34-62` labels only from `datePosted`/`expiresAt`/`liveness`. Under 14 days it is "Fresh" (`:25,59`), whatever `updated_at` says. Search and Best for me don't filter on `updated_at` (F14).
- `updated_at` means last seen, refreshed at most weekly (`LAST_SEEN_REFRESH_DAYS = 7`, `job-store.ts:284`). So a live row's `updated_at` is at most about 7 days plus one run old, and 14 days (= `MERGE_TAKEOVER_DAYS`, `:293`) is a safe "unseen" threshold.
- **Recommendation: badge, don't hide.** The file's own invariant (`freshness.ts:8-9`, spec #4) is "only labels… never hidden". Add an input `lastSeenAt` (`jobs.updated_at`) and a state `unseen` ("Not seen recently", in `CAUTION_STATES`) when `now - lastSeenAt > 14 d`. It wins over `fresh`/`active` and loses to `expired`. Thread `updatedAt` into the readers of `computeFreshness` (`components/canvas/job-card.tsx`, `lib/apply-caution.ts`). Optionally sort unseen rows last in Best for me, which counts as down-ranking, not hiding; decide with the owner. Tests: `apps/web/lib/freshness.test.ts` (13 d → fresh, 15 d unseen → `unseen` caution, expired beats unseen, null `lastSeenAt` → unchanged behaviour) and `apps/web/lib/apply-caution.test.ts`.
- **Delete once:** the refused sources' rows (LinkedIn 4,323, BuiltIn 3,453, 326 from six small feeds). F14 says none is referenced. The 90-day cleanup would remove them only from about 2027-03 (`work/cleanup.ts:22,167`), and only under `JOBS_CLEANUP_MODE=delete`. A one-off delete is a production data deletion, so it needs the operator's explicit yes. Run query 5 first to recount and confirm zero references. The delete itself must also remove the side rows: cleanup does that in its batch transaction, a hand delete must do it explicitly, or the next scheduled fill prunes them. BuiltIn must be deleted only after 0.7.0 deploys, because Spec 10016 gives BuiltIn new `builtin-<n>` ids, so the old ids would never be seen again anyway. Deleting before the deploy loses nothing.

### (c) About 217 SmartRecruiters `robots_disallowed` lines per full run: item 4, F21

- Already safe in Assay: `robots_disallowed` is in `STALE_WARN_REASONS` (`packages/triggers/src/ingest/run-sync.ts:493`), so it never alarms. The run's `ok` (`:337`) ignores problem sources. Stale-source verdicts apply only to sources with rows, and SmartRecruiters has none (the full sync has never run). Covered by `run-sync.test.ts:470` and `:478`.
- **Recommendation:** no code. Add one line to `docs/internal/CRON_ENDPOINTS.md` (full-sync section): "expect about 217 `robots_disallowed` problem sources from SmartRecruiters company sources (its API's robots.txt admits only LinkedInBot); a warning, not a failure." Optionally add a `run-sync.test.ts` case with a 217-entry `problemSources` list of `robots_disallowed` that gives `ok: true` and no alarm.

### (d) Never set `linkedinFetchDescription` or `detail-all` on shared sync requests: item 5, F3

- Complies. `BASE_INPUT` (`packages/triggers/src/ingest/config.ts:212-217`) is `descriptionFormat`, `distance` and `country`. The plan adds only `searchTerm`/`siteCategories`/`resultsWanted` (`:256-261`, `:285-290`). The route schema (`apps/web/lib/jobs-sync-route.ts:65-77`) accepts only mode, searchTerms, resultsWanted, siteCategories and deadlineMs, and passes the first four (`:229-231`). The only mention in the repo is the client type (`packages/jobs-api/src/types.ts:80`). `descriptionDepth` appears nowhere, which also satisfies "don't add `descriptionDepth` to `BASE_INPUT`" (Softy).
- **Recommendation:** pin it. In `packages/triggers/src/ingest/config.test.ts`, assert that for both modes every `input` has exactly the allowed key set and no `linkedinFetchDescription`/`descriptionDepth`, with a comment citing Trommel F3. Add one line to `.claude/rules/jobs-sync.md`.

### (e) Evaluation reads 3,000 description characters; Best for me reads 20,000: item 6, F17

- Evaluation: `packages/ai/src/tools/evaluate-job.ts:134` `description: (job.description ?? "").slice(0, 3000)`. That slice feeds the prompt **and** `overlapLine` (`:196`, `:229` → `:153-159`), whose "candidate skills the title or description mentions" is a free, deterministic computation (`jobSearchTerms`). The deal-breaker evidence text (`:142-146`) uses the same slice, which is consistent: the model saw only that much. The chat tool `get-job-details.ts:61` also slices to 3,000.
- Best for me / chat skills: `job_search_terms`, built from the first 20,000 characters (`packages/utils/src/skill-terms.ts:16,95`).
- So a skill named after character 3,000 counts in Best for me and is invisible to the evaluation's "mentions" line. That was F17's observation on Dice (1 to 5 skills found only past 3,000).
- **Recommendation:** pass the full `job.description` to `overlapLine` (`jobSearchTerms` caps it at 20,000 itself), so both readers agree, at zero token cost. Keep the prompt slice at 3,000; raising it adds tokens to every paid evaluation, so it is a separate, measured decision. Test: `packages/ai/src/tools/evaluate-job-skills.test.ts`, where a job with no listed skills and "Kubernetes" only at character 5,000 has the prompt's overlap line name Kubernetes while the prompt's description stays 3,000 characters.
- Related (Phase H item 6, second sentence), confirmed: job alerts match skills with `jobs.skills ?| array[...]` (`packages/triggers/src/work/job-alerts.ts:551-557`), which is exact, case-sensitive, and finds nothing in the roughly 90% of postings that list no skills. `@ever-hust/db`'s `jobListsAnySkill` (`packages/db/src/skill-sql.ts:30`) is the shared, normalised lookup Best for me uses. Recommend switching the alert filter to it. Test: `packages/triggers/src/work/job-alerts.test.ts` (alert skill `python` matches a job listing `Python`, and a job with no listed skills that mentions it, per `jobListsAnySkill`'s semantics). Check with the owner whether "mentions" (description) should count for alerts, since that widens the digests.

## 5. Proposed plan order

1. Assay: entity decode at ingest (item 1); pin test (4d); overlap line on the full text (4e); fill schedule (4a). These are independent and small.
2. Assay: `unseen` freshness badge (4b), and alert skills via `jobListsAnySkill` (owner call on mention semantics).
3. Operator: run section 6, approve the one-off delete of refused-source rows (after 0.7.0 for BuiltIn).
4. Trommel session: decode in `normalizeJobPost` (new spec); ship 0.7.0; per-plugin work-mode mappings only if query 4 shows volume.

Unresolved questions (recommended answer):
- Decode descriptions too? No: Markdown already decodes on render.
- Hide unseen rows? No, badge them (spec #4 invariant). Down-ranking them in Best for me is optional.
- One-off delete of refused rows now? Yes for LinkedIn and the six feeds; BuiltIn after 0.7.0.
- Alerts match description mentions? Ask the owner. Default: listed skills only, normalised.
- Raise the 3,000-char prompt slice? Not now. Measure token cost first.

## 6. Read-only production SQL (for the operator; standby replica)

All are SELECTs. Run inside `BEGIN READ ONLY; SET LOCAL statement_timeout = '120s'; … ROLLBACK;`. Columns per `packages/db/src/schema/jobs.ts`: the source is `site`.

```sql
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
```
