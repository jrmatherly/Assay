import { runBackfillWorkMode } from "@ever-hust/triggers/work";
import { createCronHandler } from "../../../../lib/cron-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Batches stop at a 240 s work budget (call again while `remaining` is above 0); keep headroom above it.
export const maxDuration = 300;

/**
 * POST /api/cron/backfill-work-mode — one-off after the work-mode deploy, called by hand until
 * `remaining` is 0. CRON_SECRET-guarded, idempotent, no Trigger task. See docs/internal/CRON_ENDPOINTS.md.
 */
export const POST = createCronHandler("backfill-work-mode", () => runBackfillWorkMode());
