import { additionalFiles } from "@trigger.dev/build/extensions/core";
import { defineConfig } from "@trigger.dev/sdk";

/**
 * Trigger.dev v4 config for Hust's scheduled/background tasks (packages/triggers/src):
 * job sync, job alerts, evaluation batch, cleanup, follow-up nudges (#9), funnel snapshots (#8).
 * The project ref comes from TRIGGER_PROJECT_REF. Only the Trigger.dev CLI loads this file.
 */
const project = process.env.TRIGGER_PROJECT_REF?.trim();
if (!project) {
  throw new Error("TRIGGER_PROJECT_REF is not set. Set it to your Trigger.dev project ref (proj_...) before running the Trigger.dev CLI.");
}

export default defineConfig({
  project,
  runtime: "node",
  logLevel: "info",
  // Cap any single task run; the data tasks are well under this.
  maxDuration: 600,
  dirs: ["./packages/triggers/src"],
  build: {
    // The in-process sync-jobs task geocodes from this data file (packages/triggers/src/ingest/gazetteer.ts),
    // which it reads from process.cwd() at run time; this copies it to the same relative path.
    extensions: [additionalFiles({ files: ["./packages/triggers/data/**"] })],
  },
  retries: {
    enabledInDev: false,
    default: {
      maxAttempts: 3,
      factor: 2,
      minTimeoutInMs: 1_000,
      maxTimeoutInMs: 30_000,
      randomize: true,
    },
  },
});
