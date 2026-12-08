import { runBackfillCoordinates } from "@ever-hust/triggers/work";
import { createCronHandler } from "../../../../lib/cron-route";
import { cronBackfillCoordinatesSchema } from "../../../../lib/cron-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Batches stop at a 240 s work budget (call again with the returned `cursor` until `done`); keep
// headroom above it.
export const maxDuration = 300;

/**
 * POST /api/cron/backfill-coordinates — re-geocodes every job's location from the bundled GeoNames
 * gazetteer and clears coordinates it cannot place, so none from Google stay. Called by hand after
 * the deploy, with `{ "cursor": <last result.cursor> }` until `result.done`. CRON_SECRET-guarded,
 * idempotent, no Trigger task. See docs/internal/CRON_ENDPOINTS.md.
 */
export const POST = createCronHandler("backfill-coordinates", (body) => runBackfillCoordinates(body), cronBackfillCoordinatesSchema);
