import { runPurgeOutOfCountry } from "@ever-hust/triggers/work";
import { createCronHandler } from "../../../../lib/cron-route";
import { cronPurgeOutOfCountrySchema } from "../../../../lib/cron-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Batches stop at a 240 s work budget (call again with the returned `cursor` until `done`); keep
// headroom above it.
export const maxDuration = 300;

/**
 * POST /api/cron/purge-out-of-country — one-off (gate G14): deletes stored jobs whose known
 * countries are all outside the allowed list, using the sync's country filter and the cleanup's
 * reference guard. `dry-run` by default; `{ "mode": "delete" }` deletes. Called by hand with
 * `{ "cursor": <last result.cursor> }` until `result.done`. CRON_SECRET-guarded, no Trigger task.
 * See docs/internal/CRON_ENDPOINTS.md.
 */
export const POST = createCronHandler("purge-out-of-country", (body) => runPurgeOutOfCountry(body), cronPurgeOutOfCountrySchema);
