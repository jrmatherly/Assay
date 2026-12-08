# Keeping a stored expiry when a sync sends none (Trommel Q-160)

Researched 2026-12-08 for the owner's decision. Production numbers are read-only counts taken at 13:38 UTC, before any sync had run on Ever Jobs 0.8.0.

## The question

Ever Jobs 0.8.0 sends an optional `expiresAt` per job. Assay stores it in `jobs.expires_at`, an ordinary content column (`CONTENT_COLUMNS`, `packages/triggers/src/ingest/job-store.ts:200`), so a run without it writes null over a stored date. Trommel holds Dice's expiry until Assay keeps a stored one (Q-160).

## Findings

1. **Dice would flip on most rows.** Dice reads a job's page, which carries the expiry, for at most 25 new jobs a scrape, and keeps what it read for 7 days in process memory (a restart clears it). In production 821 of 5,909 Dice rows hold a complete description; in the last 24 h 2,103 incomplete and 821 complete Dice rows were written or refreshed. The expiry would follow the same pattern: a date on one run, null on the next.
2. **A flip is a full row rewrite.** `contentChanged` compares `expires_at` like any content column (`job-store.ts:381`), so each flip rewrites the job row and its `job_search_terms` side row and grows the GIN pending lists that ranking speed depends on. The description guard (v0.3.12) already stops the same flip for the description itself.
3. **Users would see it.** Best for me leaves out a job past its expiry (`jobNotExpired`, `packages/db/src/skill-sql.ts:54`, since v0.3.14), and the freshness badge shows "Expired" (`apps/web/lib/freshness.ts:51`). Under the current rule both come and go between runs.
4. **Absence means "unknown".** Google's JobPosting guidance tells publishers to leave out `validThrough` when they "do not know when the job will expire". A missing value is not a statement that the job no longer expires. Assay already treats opt-in signals this way: a missing liveness or legitimacy verdict keeps the stored one (`incomingSignals`, `job-store.ts:268`).
5. **Other sources are unaffected either way.** Himalayas and bdjobs send an expiry on every row that has one; a new date always wins under either rule. The one case where they omit it is a cached 0.7.0 response during an upgrade, which the keep rule absorbs. varbi, tribepad, hireserve and applied have no rows in production.
6. **Cleanup cannot delete on it today.** `JOBS_CLEANUP_MODE` is unset in production, so the cleanup only counts; its "expired" rule (`packages/triggers/src/work/cleanup.ts:161`) will start counting rows once expiries arrive.

## Risk of keeping

A Dice job read once with an expiry that the employer later extends keeps the old date until Dice reads its page again (only when it is among the newest uncached jobs of a scrape). After the old date passes, Best for me hides it and its badge says "Expired" while Dice still lists it. How often this happens is unknown; it is measurable: Dice rows past their expiry that a sync saw within the last 8 days (`updated_at` refreshes at most weekly for an unchanged row).

## Options

- **A. Keep the stored date when a run sends none** (recommended). A new date always replaces it. The comparison uses the kept value, so a run without a date writes nothing. Merge takeovers keep it too (same posting). Ships in v0.3.16 with a unit and an integration test; then Trommel sends Dice's expiry.
- **A+. A, and a sighting after the stored date clears it.** Treats "still listed after its expiry" as newer evidence than the old date. Costs one more condition and some flip churn on jobs that stay listed past their date. Build only if the measurement below shows the risk is real.
- **B. Keep erasing.** Dice never sends its expiry; Best for me and the badge miss Dice expiries.

## Measurement after A ships

One week after Dice sends expiries: count Dice rows with `expires_at < now()` and `updated_at > now() - interval '8 days'`, against Dice rows with any expiry. Build A+ if it is above about 2% or 50 rows. Keep `JOBS_CLEANUP_MODE` unset until then.
