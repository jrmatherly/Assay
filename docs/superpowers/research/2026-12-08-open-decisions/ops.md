# Assay ops maintenance research (2026-12-07/08)

Read-only. No tracked file edited, nothing committed or pushed, no production access. Only `git fetch upstream` and read-only `gh api` / `npm view` calls. Line numbers are at `develop` `258821d`.

---

## 1. Langfuse prompt `orchestrator-system`

### Code
- `packages/ai/src/prompts.ts:25-37` `getLangfuseClient()` returns a client whenever `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` are set. The same two keys turn on tracing (`apps/web/instrumentation.ts`, `.claude/rules/env-startup.md:41`). So a deployment that wants traces also always fetches prompts. There is no separate switch.
- `prompts.ts:243-272` `getOrchestratorPrompt()` calls `client.prompt.get("orchestrator-system", { label: "production" })`. If that throws it logs `console.warn("[langfuse] Failed to fetch prompt, using default:", …)` (`:266-269`) and returns `finishOrchestratorPrompt(DEFAULT_ORCHESTRATOR_PROMPT)`.
- `prompts.ts:277-308` `getPrompt(name, fallback)` is exported (`packages/ai/src/index.ts:31`) but only tests call it. Nothing in `apps/` or `packages/` calls it.
- Called once per chat turn: `packages/ai/src/agents/orchestrator.ts:92`.
- SDK behaviour (`node_modules/@langfuse/client/dist/index.mjs:1817-1889`, `@langfuse/client` ^6.2.0):
  - A cache miss makes a blocking fetch.
  - A failed fetch is **not cached**: `fetchPromptAndUpdateCache` (`:1890-1924`) caches only a successful fetch.
  - So with the prompt missing, **every chat turn makes a blocking HTTP GET to Langfuse that returns 404** before the model call. The SDK also logs its own `logger.error("Error fetching prompt …")` (`:1921`), so each turn writes two log lines.
  - `get()` takes a `fallback` option (`:1835-1866`). It returns a `TextPromptClient` with `isFallback = true`, but it still makes the fetch on every call, because nothing is cached on failure.

### Is a missing prompt expected in this fork?
- Yes. the 2026-12-04 handoff: "Each chat logs a 404 for the Langfuse prompt `orchestrator-system` and uses the built-in prompt. Expected: the prompt does not exist, and the owner decided not to create one by accident." the 2026-12-04 handoff (in "Next") adds: "none exists on the owner's Langfuse."
- `.claude/rules/ai-chat.md:89` documents the log: "When the prompt is missing, the server logs `Failed to fetch prompt, using default` and serves the local text." It also warns that a stored prompt reaches the model as written, so a copy carrying "Hust" would ship upstream's brand.
- `deviations.md` has no row about prompt management. The Langfuse rows (`deviations.md:32-33`) cover the span filter and SDK 6.
- `prompts.ts:12` says the Langfuse prompt is "Optional setup … without it the local fallback serves".

### Assessment
The log is noise, but the fetch is not free: one extra round trip to Langfuse per chat turn, on the critical path. If Langfuse is slow or down, the delay lasts until the SDK's fetch timeout. Publishing the prompt would create a second source of truth:
- every tool or capability change in `DEFAULT_ORCHESTRATOR_PROMPT` would then need a republish (`.claude/skills/new-ai-tool/SKILL.md:55`);
- it would override the file. Today the code-appended notes (grounding, approval, deal-breakers, untrusted content) already exist because a stored prompt drifts.

### Recommendation
1. **Stop fetching unless asked to.** Add an opt-in flag such as `LANGFUSE_PROMPTS_ENABLED=true` (name to decide), read in `getLangfuseClient()` or at the top of `getOrchestratorPrompt`/`getPrompt`. With it unset, the code default is used and nothing is fetched. Tracing stays on. Document the flag in `apps/web/.env.example` and `assay.env.example`, and add a row to `deviations.md`: upstream fetches whenever the keys are set. Tests: `prompts.test.ts` already mocks the client, so add one case where the keys are set and the flag is off, and check that no fetch happens.
2. If the flag is on and the fetch fails, cache the miss for about 5 minutes (a module-level `missUntil`), so a missing prompt costs one fetch per 5 minutes rather than one per turn. Log at `warn` once per miss window, not on every call.
3. **Do not publish** the prompt on the owner's Langfuse. The reasons are the drift and brand risk above, and the 2026-12-04 decision.
4. Optional: delete `getPrompt` (dead code), or keep it to stay close to upstream. Keeping it costs nothing.

### Onboarding bullets (`prompts.ts:91-111`)
Compared with the `savePreferences` schema (`packages/ai/src/tools/save-preferences.ts:12-97`):
- `:100` "Role level (junior, …)" is singular, but the schema field `roleLevel` is an **array** (`:44-48`). The tool's description says "one or more of".
- `:104` gives the timeline in words ("1-2 weeks", "just exploring"). The enum is `1-2-weeks`, `just-exploring` (`:68-73`), and the field description maps the words to the values.
- `:96` "job type: fulltime, parttime, contract, internship" maps to `jobTypes` (an array). Fine.
- `:97`, `:102`: `targetRoles`, `targetSkills` and `profileSkills` are named correctly.
- `:105` "Any deal-breakers (things to avoid)" does not name the field `dealBreakers`, though the tool describes it.
- `:103` company size values match the `companySizes` enum.
- This was already recorded and left alone on purpose (the 2026-12-04 handoff). A wrong value is refused by Zod and costs one step. Nobody has tested whether a real model maps the words.
- Cheap fix: change `:100` to "Role levels (one or more of: …)". Change `:104` to "Timeline (immediately, 1-2-weeks, 1-month, just-exploring)", or add "save in preferences.timeline". Change `:105` to "… (save in preferences.dealBreakers)". The text is code-only, so no Langfuse republish is needed. `prompts.test.ts` has prompt-content assertions to extend.

---

## 2. Google geocoding `OVER_QUERY_LIMIT` in the sync

### Code
- `packages/triggers/src/ingest/geocoder.ts` is the sync's geocoder (spec `docs/specs/01a-full-and-keyword-sync/spec.md:72`, FR-8).
  - `googleGeocoder` (`:~95-137`) maps `OVER_QUERY_LIMIT`, `OVER_DAILY_LIMIT` and HTTP 429 to `quota`, and `REQUEST_DENIED` to `denied`.
  - `GeocodeMemo` (`:181-250`) is the process memo. `blockGoogle()` (`:231-234`) sets `blockedUntil = now + blockMs`, where `blockMs` defaults to **1 h** (`:195`). `googleBlocked()` (`:237-239`) returns the reason only while `blockedUntil > now`.
  - One process-wide instance: `processGeocodeMemo` (`:253`), wired in `packages/triggers/src/ingest/index.ts:61-63`.
  - `RunGeocoder`:
    - the constructor (`:283-291`) starts the run stopped and logs "Google geocoding is paused for this process (OVER_QUERY_LIMIT earlier); stored coordinates only this run" while the block is active;
    - the `quota` case (`:378-383`) blocks the memo and stops the run;
    - the per-run cap comes from `JOBS_SYNC_GEOCODE_MAX_CALLS` (default 500, full runs) and `JOBS_SYNC_KEYWORD_GEOCODE_MAX_CALLS` (default 100, keyword runs) (`packages/triggers/src/ingest/config.ts:146,171`).
- `apps/web/app/api/admin/geocode/route.ts:29-67` is an admin backfill of 25 rows. It bails out after consecutive failures and keeps no state between calls.
- `packages/triggers/src/map-job.ts:99-…` holds the older `geocodeLocation`, with a process cache of 5000 entries that caches null on any failure, quota included. It is exported (`packages/triggers/src/index.ts:25`), but **only a test calls it** (`packages/db/src/jobs-insert-guard.test.ts:582`). It is not on the sync path.
- `apps/web/app/api/geocode/route.ts` is the user-facing geocode proxy. It is separate and has no latch.

### "Stays off until the pod restarts": not supported by the code
- The source of the claim is the session handoff: "hit `OVER_QUERY_LIMIT` at 00:17:57 UTC on v0.3.10 and stays off until the web pod restarts (the v0.3.11 rollout restarted it)."
- The code re-enables Google **1 h** after the last quota answer (`geocoder.ts:195,231-239`), and nothing else keeps it off.
- A restart clears it early only because the memo lives in memory.
- What looks like a permanent latch is most likely this sequence:
  1. 1 h after the block, the first run calls Google again.
  2. The quota is still exhausted, so Google again answers `OVER_QUERY_LIMIT` and the block renews for another hour.
  3. That repeats until the daily quota resets at **midnight Pacific** (Google docs, below).
  4. Between renewals, every 15-minute keyword run logs only the "paused" line.
- **Check before changing code:** in the web pod logs after a quota hit, look for `Google answered OVER_QUERY_LIMIT` repeating about hourly, interleaved with `paused for this process`.
  - Seen: the latch works as designed, and the cause is an exhausted daily quota.
  - Not seen: there is a bug I did not find, for example a pod clock problem or a second memo.
- The run summary log (`run-sync.ts:653`) prints `geocodeCalls` and `geocodeReused` but not the stop reason, so the logs do not show quota state directly.
- Observed in the same window: v0.3.10 and v0.3.11 went live about 40 min apart (00:11 → 00:52 UTC), less than the 1 h block. So "until restart" was never really tested. The restart came first.

### Google's current behaviour (checked 2026-12-07)
- **Pricing** (`https://developers.google.com/maps/billing-and-pricing/pricing`): Geocoding is the "Essentials" SKU. The first **10,000 events a month are free**, then **$5.00 per 1000** up to 100k, $4.00 per 1000 up to 500k, and so on. Usage is aggregated per billing account per month. Billing must be enabled.
- **Quotas** (`https://developers.google.com/maps/documentation/geocoding/usage-and-billing`):
  - "Daily quotas are refreshed daily at midnight Pacific time."
  - The QPM limit counts client-side and server-side calls together.
  - When a quota is reached, the service stops responding to requests.
  - Quotas, including a self-imposed requests-per-day cap, are edited under Google Maps Platform › Quotas.
  - The sync's calls are sequential with a 5 s timeout, so the QPM limit is not plausible. A **requests-per-day cap on the project** is the likely trigger: either set by the owner, or the 10k-a-month free tier with a cap configured to stay free.
- **Caching terms** (`https://developers.google.com/maps/documentation/geocoding/policies`): Geocoding latitude and longitude may be cached for **up to 30 consecutive calendar days**, then deleted. Place IDs may be stored indefinitely.
  - The sync's process memo (24 h) is within that limit.
  - The "stored coordinates" reuse is not. `job-store.ts:872,887` (`findCoordsForLocations`, `loadStoredCoords`) reuses `jobs.latitude`/`longitude` written by earlier Google calls, with no age limit.
  - This is a terms-of-service exposure, not a bug. Flagged for the owner's decision.

### Recommendation
1. **Measure first**, using the log check above. Also check the Cloud console quota page for a requests-per-day cap and the month-to-date Geocoding count.
2. **Code (small):**
   - On `OVER_DAILY_LIMIT`, or on a second consecutive `quota` right after a block ends, block until the next midnight Pacific (`America/Los_Angeles`) instead of 1 h.
   - For `OVER_QUERY_LIMIT`, keep 1 h, or back off exponentially: 15 min, 30, 60 and so on, capped at the next Pacific midnight.
   - Keep `REQUEST_DENIED` at 1 h.
   - Add the geocoder `stoppedReason` to the run summary line (`run-sync.ts:653`) so the logs show the state.
   - Tests: `geocoder.test.ts` already injects `now`.
3. **Quotas:**
   - Size `JOBS_SYNC_KEYWORD_GEOCODE_MAX_CALLS` (default 100 per run) against a daily budget: 96 keyword runs a day × 100 = up to 9,600 calls a day, which can use up 10k free calls in one day.
   - Either set a daily cap in Google that the sync respects, or lower the keyword cap. A total of about 300 calls a day stays inside the free tier.
4. **Caching:** reuse is already wide (run memo, process memo, stored coordinates). A persistent geocode cache table is not worth it until the 30-day question is settled. If the owner wants strict compliance, store `place_id` plus a `geocoded_at` timestamp and expire coordinates after 30 days. That is a larger change.
5. The legacy `geocodeLocation` in `map-job.ts` caches null on a quota answer for the whole process. It is not on the sync path today. Delete it, or leave it for port parity. Low priority.

---

## 3. `apps/mobile/README.md` says "Hust Mobile App"

- The file is one line, `# Hust Mobile App`, and `apps/mobile/` holds nothing else. It is not a workspace package and has no `package.json`. Upstream's file is identical (`git show upstream/develop:apps/mobile/README.md`).
- Fork-name row (`deviations.md:70`): "The code rename comes later. Until then identifiers, code names and `@ever-hust/*` keep 'hust'. What users see already says Assay (see the brand row above, 2026-12-05)."
- Brand row (`deviations.md:46`): visible text says Assay. The guard is `apps/web/lib/__tests__/brand-literals.test.ts:30`, which greps `apps packages .github` but **excludes `*.md`**, so this README is not checked.
- The README row (`deviations.md:53`, 2026-12-07) already rewrote the root README to say Assay. `AGENTS.md` ("Fork"): "Fix text or code that is wrong for this fork … This covers corrections … not the code rename."
- **Verdict:** documentation text is in scope. It is a product name in prose, not an identifier, so the "code rename waits" rule does not cover it. Change it to `# Assay Mobile App (placeholder)`, or delete `apps/mobile/` entirely, since there is no mobile app. Recommended: edit, not delete. Deleting would make a later upstream mobile commit conflict for no gain. Port cost: one line. Either extend the README row in `deviations.md` to name `apps/mobile/README.md`, or add a short row.
- Other `.md` files under `apps/` and `packages/` may still say "Hust". Not audited here. `git grep -nw Hust -- 'apps/**/*.md' 'packages/**/*.md'` would list them.

---

## 4. E2E assumes the seeded jobs start at id 1

### Specs that depend on ids
- `tests/e2e/auth.setup.ts:58-59,69`: applications for job ids 1 and 2, and a 95-score evaluation for job 2 (Best for me's deterministic top result).
- `tests/e2e/authed/job-detail-id.authed.spec.ts:30-41`: reads the title of `jobs.id = 1`, then opens `/jobs/1`.
- `tests/e2e/authed/favorites.authed.spec.ts:9,18`: `jobId: 1`.
- `tests/e2e/authed/hidden-jobs.authed.spec.ts:9`: `jobId: 3`.
- These do **not** depend on ids:
  - `tests/e2e/jobs.spec.ts:20-36,96-119` (unauthenticated redirects, or responses that accept 200 or 404);
  - `tests/e2e/authed/id-and-body-parsing.authed.spec.ts` (out-of-range ids);
  - `tests/e2e/profile.spec.ts:103,110` (alert ids, unauthenticated).

### Seed and CI
- `packages/db/src/seed.ts:1288-1306` inserts 120 jobs in batches of 30 with `.onConflictDoNothing()`. It does not truncate and does not reset the sequence. A conflict still uses up sequence values.
- CI (`.github/workflows/ci.yml`), in order:
  1. `db:push` (`:231`);
  2. the job-store, work-mode backfill and search-terms integration tests (`:241`). `job-store.integration.test.ts:156,426` runs `TRUNCATE jobs RESTART IDENTITY CASCADE`;
  3. the apply and preferences race tests (`:249`). They insert jobs and **delete only their own rows**, which advances the sequence;
  4. Best for me (`:258`). Its `afterAll` runs `TRUNCATE jobs RESTART IDENTITY CASCADE` (`apps/web/lib/__tests__/best-for-me.integration.test.ts:78-80`), with the comment "CI seeds after this test, and the E2E setup expects the seeded jobs to start at id 1";
  5. `pnpm db:seed` (`:262-263`).
- So today, id 1 holds only because the **last** integration step before the seed resets the identity in its `afterAll`. That is fragile in two ways:
  - Reordering the CI steps, adding a step that inserts jobs between Best for me and the seed, or skipping Best for me (its env var unset) breaks the E2E specs with misleading failures.
  - Locally, `pnpm db:seed` on a database that already had jobs never yields id 1.

### Recommendation: look the ids up (preferred)
- Do not put `TRUNCATE jobs RESTART IDENTITY CASCADE` into `seed.ts`. `pnpm db:seed` is also the dev seed (`AGENTS.md`), and CASCADE would wipe `applications`, `user_jobs`, `evaluations`, favorites and hidden jobs on a developer's database.
- Instead, `auth.setup.ts` already imports `db`. Have it select the first three seeded job ids, for example `select id from jobs where site = <seed marker> order by id limit 3`, or by a seed-only `source_url` prefix if the seed has one. Then:
  - use them for its own inserts;
  - write them to a fixture file next to `AUTH_FILE` (for example `tests/e2e/.auth/seed-ids.json`), or export a helper `seededJobIds()` that runs the same query;
  - read them in `job-detail-id`, `favorites` and `hidden-jobs`.
- Optionally, keep a CI-only guard: a separate `TRUNCATE jobs RESTART IDENTITY CASCADE` step right before `db:seed` in `ci.yml`, on the throwaway `hust_test` database. That makes the current assumption explicit and cheap. Doing both is fine; the lookup is what removes the fragility.

---

## 5. Dependabot alerts (open, default branch)

Command: `gh api "repos/jrmatherly/Assay/dependabot/alerts?state=open&per_page=100"`. Result: 8 open alerts. Patched ranges were confirmed with `gh api /advisories/<GHSA>`: none of the advisories has a backport, so each fix needs the major version named.

| # | Package | Severity | Manifest | Fixed | Installed path (`pnpm why -r <pkg>@<ver>`) | Dev or runtime in practice |
|---|---|---|---|---|---|---|
| 222 | glob | medium | pnpm-lock.yaml | 14.0.6 (`<=14.0.5`) | 7.2.3 via ts-jest/babel-jest › babel-plugin-istanbul › test-exclude 6; 10.5.0 via jest 30.2 (@jest/reporters, jest-config, jest-runtime); 13.0.7 via `@sentry/nextjs` 10.78 › `@sentry/bundler-plugins` | jest is dev only. Sentry's bundler plugin runs at **build time** (Dependabot labels it runtime because `@sentry/nextjs` is a dependency) |
| 216 | glob | medium | pnpm-lock.yaml | 14.0.6 (`>=13.0.5 <=14.0.5`) | 13.0.7 (Sentry, above) | build time |
| 219 | minimatch | medium | pnpm-lock.yaml | 11.0.8 (`>=7.4.0 <=11.0.7`) | 9.0.9 via jest's glob 10; 10.2.6 via Sentry's glob 13. (3.1.5 via eslint is out of range; 11.0.10 is fixed) | dev and build |
| 213 | minimatch | medium | pnpm-lock.yaml | 11.0.1 (`>=7.0.0 <11.0.1`) | 9.0.9 and 10.2.6, same paths | dev and build |
| 132 | esbuild | medium | pnpm-lock.yaml | 0.25.0 (`<=0.24.2`) | 0.18.20 via drizzle-kit 0.31.11 › @esbuild-kit/esm-loader › @esbuild-kit/core-utils | dev; also in the migrate image if it runs drizzle-kit. The advisory concerns esbuild's **serve** dev server, which is never started |
| 121 | cross-spawn | high | apps/docs/pnpm-lock.yaml | 7.1.1 | 7.0.6, pinned exactly by `@cloudflare/nimbus-docs` 0.20.2 (the latest) | docs build. Windows only (the docs image is Linux) |
| 120 | cross-spawn | high | apps/docs/pnpm-lock.yaml | 7.1.0 | same | same |
| 106 | cross-spawn | critical | apps/docs/pnpm-lock.yaml | 7.1.0 | same | same |

- **Renovate PRs: none, by design.**
  - `gh pr list --state all` lists only #1, "Configure Renovate - autoclosed", and no PR is open.
  - `renovate.json` enables only `github-actions`, `dockerfile` and `custom.regex`, sets `"vulnerabilityAlerts": { "enabled": false }`, and says "npm packages are bumped by hand while porting upstream".
  - Dependabot security updates are off (the 2026-12-04 handoff).
- Newest versions (`npm view`, 2026-12-07):
  - glob 15.0.2 and minimatch 11.0.11;
  - `@sentry/nextjs` and `@sentry/bundler-plugins` 11.24.0. bundler-plugins@latest depends on `glob ^14.0.6` (fixed);
  - jest 30.5.2, whose `@jest/reporters` still uses `glob ^13.0.6`, still vulnerable to #222 and #216;
  - test-exclude 8.0.0 (`glob ^13.0.6`);
  - drizzle-kit 0.31.11 stable (1.0.0-rc.6 is the newest);
  - cross-spawn 7.1.2 and 8.0.0;
  - glob 14.0.6 needs `minimatch ^11.0.5`.

### Recommendation
- **Root `package.json` `pnpm.overrides`.** Add next to the three existing overrides at `package.json:33-37`, selector-scoped as they are:
  - `"@sentry/bundler-plugins>glob": "^14.0.6"`. Clears 13.0.7 and with it minimatch 10.2.6. Alternative: bump `@sentry/nextjs` to 11.x, a major bump that also clears it and is the cleaner long-term fix, but it is a framework-integration major. Do it as its own task.
  - `"glob@>=13.0.5 <14.0.6": "^14.0.6"`, or the narrower `"@jest/reporters>glob"`, `"jest-config>glob"` and `"jest-runtime>glob"` set to `^14.0.6`. Moving glob 10 to 14 crosses API majors (glob 10 → 11 dropped the sync callback forms, and later majors raised Node minimums). Jest calls `glob.sync`/`globSync`, which still exists in 14, but run `pnpm test` to confirm.
  - `"minimatch@>=7.0.0 <11.0.8": "^11.0.8"`. Run `pnpm test` and `pnpm lint`.
  - Leave glob 7.2.3 under test-exclude 6 (alert #222). Forcing glob 7 to 14 breaks test-exclude's callback API. Instead, bump to `babel-plugin-istanbul` 8, which ships `test-exclude ^7.0.1`, and check whether that version's glob is in range. If it still is, **dismiss #222 for that path as dev-only and not reachable** (test-exclude's ignore patterns come from our Jest config, not from untrusted input).
  - `"@esbuild-kit/core-utils>esbuild": "^0.25.0"`, a common, low-risk fix. Or dismiss #132 as "vulnerable code not used": drizzle-kit never starts esbuild's serve.
- **`apps/docs`, its own pnpm workspace:** add `overrides: { cross-spawn: "^7.1.2" }` in `apps/docs/pnpm-workspace.yaml`, or `pnpm.overrides` in `apps/docs/package.json`, then `pnpm install` there. 7.0.6 to 7.1.x is a minor bump. Real risk is nil on Linux, but it is the only critical alert and costs one line.
- After any lockfile change, run `pnpm build`, `pnpm test` and `pnpm lint`, and build the docs image (`.deploy/docs/`). `toolchain-versions.test.ts` is not affected.
- Record new overrides in `deviations.md` only if upstream lacks them, which is true for all of these. One row: "security overrides".

---

## 6. Upstream review

- Skill: `.claude/skills/upstream-review/SKILL.md`, with the driver at `.claude/skills/upstream-review/scripts/upstream-review.sh`. The window runs from `lastReviewedSha` to the upstream tip. `--advance` refuses unless a decision log names the end SHA (`SKILL.md:41,75,100`).
- `docs/upstream-review/watermark.json`: `lastReviewedSha` = `forkPointSha` = `9e671e8c1f4c7bbf51635a51779945cc532014e8` (2026-12-01). **No review has ever been logged:** `docs/upstream-review/reviews/` holds only `.gitkeep`.
- `git fetch upstream`: ok. The upstream tip is `e293986`, "Merge pull request #229 from ever-co/docs/repo-rename-links", 2026-12-06 17:56 +01:00.
- **Since `e293986` (the operator's "last seen"), there are 0 new commits.** Since the watermark, `git rev-list --count 9e671e8..upstream/develop` = 4, which is 2 merge commits plus 2 real commits:

| SHA | Subject | Files | Guess |
|---|---|---|---|
| `86791a0` | fix(ci): reference the shared registry action at ever-co/gauzy (ever-gauzy renamed to gauzy on 2026-12-05) | `.github/workflows/ci.yml`, `deploy-do-prod.yml`, `trigger-deploy.yml`, `trigger-selfhosted-deploy.yml` | **SKIP.** The fork's `ci.yml` and `trigger-deploy.yml` are rewritten and do not use `configure-registry` (grep finds it only under `private/backup/`). The other two workflows are deleted. Deviation row `deviations.md:18` |
| `234198c` | docs: use the new ever-co repo names in links (ever-hust/ever-hust → ever-co/hust, ever-jobs → ever-co/jobs, ever-gauzy* → gauzy*) | `NOTICE`, `README.md`, `apps/docs/docusaurus.config.ts`, `docs/GAUZY-INTEGRATION.md`, `docs/PRD.md`, `docs/index.md` | `README.md` and `NOTICE`: **SKIP** (`deviations.md:53`). `docusaurus.config.ts`: **SKIP**, because it is not in the fork (the docs site is Astro). `docs/GAUZY-INTEGRATION.md`, `docs/PRD.md`, `docs/index.md`: **ADAPT**, take the link updates, which are low value but correct |

- Upstream itself was renamed: `gh api repos/ever-co/ever-hust` returns `ever-co/hust`, and GitHub redirects. The old name still works for `git fetch`, but these name the old URL:
  - the remote `upstream` (`https://github.com/ever-co/ever-hust`);
  - `watermark.json` `upstreamUrl`;
  - `AGENTS.md` ("fork of `ever-co/ever-hust`");
  - `deviations.md:3`;
  - `SECURITY.md`;
  - `SKILL.md`;
  - several completed specs.
- Recommend one fork commit:
  - point `upstream` at `https://github.com/ever-co/hust`;
  - update `upstreamUrl`, `AGENTS.md`, `deviations.md:3` and `SKILL.md`;
  - leave completed specs as history.
  - Check first whether the guard test or `fork-history.sh` compares the URL.
- This is a good first real review: write `docs/upstream-review/reviews/2026-12-08-review.md` with these two verdicts and run `--advance e293986…` (full SHA). Not run here, as instructed.
