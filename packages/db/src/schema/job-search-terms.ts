import { pgTable, integer, text, index } from "drizzle-orm/pg-core";

/**
 * Each job's search words, derived from its title, listed skills and description by
 * `jobSearchTerms` and `jobSkillKeys` (`@ever-hust/utils`). One row per `jobs.id`.
 *
 * A side table, not columns on `jobs`: a GIN index there multiplied the WAL of the sync's
 * last-seen refresh about 13 times. No foreign key, so cleanup's reference guard doesn't count it
 * as a reference; `POST /api/cron/fill-search-terms` prunes rows whose job is gone, and a job with
 * no row falls back to its stored skills.
 */
export const jobSearchTerms = pgTable(
  "job_search_terms",
  {
    id: integer("id").primaryKey(),
    /** Distinct words, then distinct adjacent word pairs (`"vendor risk"`). */
    terms: text("terms").array().notNull(),
    /** The job's listed skills, normalised (`"node js"`). */
    skillKeys: text("skill_keys").array().notNull(),
  },
  (t) => [
    index("job_search_terms_terms_idx").using("gin", t.terms),
    index("job_search_terms_skill_keys_idx").using("gin", t.skillKeys),
  ],
);
