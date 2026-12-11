import { alertWindowEndProblem } from "@ever-hust/triggers/work";
import { z } from "zod";
import { INT4_MAX } from "./id-param";

/** Body of `POST /api/cron/cleanup` and `/api/cron/cleanup-expired-jobs`. */
export const cronCleanupSchema = z
  .object({
    // Can only make a run SAFER than JOBS_CLEANUP_MODE; "delete" is deliberately not accepted.
    mode: z.enum(["dry-run", "off"]).optional(),
  })
  .strict();

/**
 * Body of `POST /api/cron/job-alerts`. `windowEnd` (ISO 8601 with an offset, e.g. `...Z`) is the
 * run's fixed window end: the Trigger task sends the schedule's fire time, or the run's creation
 * time for an on-demand run, identical on every attempt. Absent → the app's current time. More than
 * 5 min in the future or more than 8 days old → 400 (`alertWindowEndProblem`).
 */
export const cronJobAlertsSchema = z
  .object({
    frequencies: z.array(z.enum(["daily", "twice_daily", "weekly"])).min(1).max(3),
    windowEnd: z
      .string()
      .datetime({ offset: true })
      .superRefine((value, ctx) => {
        const problem = alertWindowEndProblem(new Date(value), new Date());
        if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
      })
      .optional(),
  })
  .strict();

/** Body of `POST /api/cron/batch-evaluate` (same payload as the `batch-evaluate` task). */
export const cronBatchEvaluateSchema = z
  .object({
    userId: z.string().trim().min(1).max(200),
    jobIds: z.array(z.number().int().positive()).min(1).max(200),
    scoreFloor: z.number().min(0).max(100).optional(),
    max: z.number().int().min(1).max(100).optional(),
  })
  .strict();

/**
 * Body of `POST /api/cron/fill-search-terms`. Empty → fill mode. `{ mode: "rewrite", cursor? }`
 * rewrites every job's terms from the job after `cursor` (default 0); send back each returned
 * `result.cursor` until `result.done`. A cursor without rewrite mode is refused, since the fill
 * would ignore it.
 */
export const cronFillSearchTermsSchema = z
  .object({
    mode: z.literal("rewrite").optional(),
    cursor: z.number().int().min(0).optional(),
  })
  .strict()
  .refine((body) => body.cursor === undefined || body.mode === "rewrite", {
    message: "cursor needs mode \"rewrite\"",
    path: ["cursor"],
  });

/**
 * Body of `POST /api/cron/backfill-coordinates`. `cursor` (default 0) is the job id the walk starts
 * after; send back each returned `result.cursor` until `result.done`.
 */
export const cronBackfillCoordinatesSchema = z.object({ cursor: z.number().int().min(0).optional() }).strict();

/**
 * Body of `POST /api/cron/purge-out-of-country` (gate G14). `mode` defaults to `dry-run`;
 * `countries` (ISO2) defaults to `JOBS_SYNC_COUNTRIES`, and the work refuses an empty or unknown
 * list. `cursor` (default 0) is the job id the walk starts after; send back each returned
 * `result.cursor` until `result.done`.
 */
export const cronPurgeOutOfCountrySchema = z
  .object({
    mode: z.enum(["dry-run", "delete"]).optional(),
    countries: z.array(z.string().trim().min(1).max(3)).min(1).max(250).optional(),
    excludeSites: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
    cursor: z.number().int().min(0).max(INT4_MAX).optional(),
  })
  .strict();

/**
 * Body of `POST /api/cron/inbox-prune`. `mode` defaults to `dry-run`; `cursor` (default 0) is the
 * email_messages id the walk starts after; send back each returned `result.cursor` until `result.done`.
 */
export const cronInboxPruneSchema = z
  .object({
    mode: z.enum(["dry-run", "delete"]).optional(),
    cursor: z.number().int().nonnegative().max(INT4_MAX).optional(),
  })
  .strict();

export type CronCleanupBody = z.infer<typeof cronCleanupSchema>;
export type CronJobAlertsBody = z.infer<typeof cronJobAlertsSchema>;
export type CronBatchEvaluateBody = z.infer<typeof cronBatchEvaluateSchema>;
