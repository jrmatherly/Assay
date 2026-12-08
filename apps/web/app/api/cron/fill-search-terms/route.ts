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
 * rows whose job is gone. Called by hand after the deploy until `remaining` is 0, and safe to run
 * any time. Body `{ mode: "rewrite", cursor? }` instead recomputes every job's row from `cursor`,
 * writing only the rows that changed, after a tokenizer change. CRON_SECRET-guarded, idempotent,
 * no Trigger task. See docs/internal/CRON_ENDPOINTS.md.
 */
export const POST = createCronHandler("fill-search-terms", (body) => runFillSearchTerms(body), cronFillSearchTermsSchema);
