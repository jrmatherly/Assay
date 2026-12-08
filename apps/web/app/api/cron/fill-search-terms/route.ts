import { runFillSearchTerms } from "@ever-hust/triggers/work";
import { createCronHandler } from "../../../../lib/cron-route";
import { cronFillSearchTermsSchema } from "../../../../lib/cron-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Batches stop at a 240 s work budget (call again while `remaining` is above 0, or with the returned
// `cursor` until `done`); keep headroom above it.
export const maxDuration = 300;

/**
 * POST /api/cron/fill-search-terms — writes `job_search_terms` for jobs without a row and prunes
 * rows whose job is gone. Run daily by the `daily-fill-search-terms` Trigger task (03:30 UTC), and
 * safe to call by hand any time. Body `{ mode: "rewrite", cursor? }` instead recomputes every job's
 * row from `cursor`, writing only the rows that changed, after a tokenizer change. CRON_SECRET-guarded,
 * idempotent. See docs/internal/CRON_ENDPOINTS.md.
 *
 * Fill mode warns when it wrote any row: the sync writes its own side rows, so a row the fill had
 * to write means a side-row write failed.
 */
export const POST = createCronHandler(
  "fill-search-terms",
  async (body) => {
    const result = await runFillSearchTerms(body);
    if (body.mode !== "rewrite" && result.written > 0) console.warn(`[fill-search-terms] wrote ${result.written} missing side rows`);
    return result;
  },
  cronFillSearchTermsSchema,
);
