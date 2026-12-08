import { task, schedules } from "@trigger.dev/sdk";
import { callAppEndpoint } from "./app-endpoint";
import { APP_ENDPOINT_TASK_MAX_DURATION_S, CRON_ENDPOINTS, CRON_TIMEOUTS_MS } from "./cron-endpoints";
import { runsOnTrigger, SKIPPED } from "./scheduler";

/**
 * Daily search-terms fill: writes `job_search_terms` for jobs without a row and prunes rows whose
 * job is gone. The work runs in the app (`POST /api/cron/fill-search-terms`, see
 * `work/fill-search-terms.ts`), because the Trigger env has no DATABASE_URL. The sync writes its own
 * side rows, so this only catches the ones a failed side-row write left missing. A run that ends
 * with `remaining > 0` needs no retry: the next day's run continues.
 */
async function runFillSearchTermsRemote() {
  return callAppEndpoint(CRON_ENDPOINTS.fillSearchTerms, {}, { timeoutMs: CRON_TIMEOUTS_MS.fillSearchTerms });
}

export const fillSearchTermsTask = task({
  id: "fill-search-terms",
  maxDuration: APP_ENDPOINT_TASK_MAX_DURATION_S,
  run: async () => runFillSearchTermsRemote(),
});

// Run daily at 03:30 UTC, after the 03:00 cleanup
export const fillSearchTermsSchedule = schedules.task({
  id: "daily-fill-search-terms",
  maxDuration: APP_ENDPOINT_TASK_MAX_DURATION_S,
  cron: "30 3 * * *",
  run: async () => {
    if (!runsOnTrigger()) return SKIPPED;
    return runFillSearchTermsRemote();
  },
});
