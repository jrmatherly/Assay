import { createCronHandler } from "../../../../lib/cron-route";
import { cronInboxPruneSchema } from "../../../../lib/cron-schemas";
import { runInboxPrune } from "../../../../lib/inbox-prune";
import { CRON_RUN_BUDGET_MS } from "../../../../lib/inbox-limits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The walk stops at a 240 s work budget (call again with the returned `cursor` until `done`); keep
// headroom above it.
export const maxDuration = 300;

/**
 * POST /api/cron/inbox-prune — one-off, run by hand after the upgrade: removes stored inbound mail
 * that the job-mail rules would not have stored, and labels the rest. `dry-run` by default;
 * `{ "mode": "delete" }` writes. Send `{ "cursor": <last result.cursor> }` until `result.done`.
 * CRON_SECRET-guarded, no Trigger task.
 */
export const POST = createCronHandler(
  "inbox-prune",
  (body) => runInboxPrune({ mode: body.mode ?? "dry-run", cursor: body.cursor, deadline: Date.now() + CRON_RUN_BUDGET_MS }),
  cronInboxPruneSchema,
);
