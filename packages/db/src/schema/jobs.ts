import {
  pgTable,
  text,
  timestamp,
  boolean,
  jsonb,
  integer,
  numeric,
  index,
} from "drizzle-orm/pg-core";
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

/**
 * Runs of word breaks, as a Postgres regex: ASCII characters that are not letters or digits, plus
 * common non-ASCII spaces and punctuation (no-break space, « » ·, U+2000-206F, the CJK space and
 * punctuation in U+3000-303F but not its letters and numerals such as 々 and 〇).
 * Not `[^[:alnum:]]`: production's database uses the C locale, where that class would split `é` or
 * `東京` too, while it reads every non-ASCII character as part of a word, so a decoded `&nbsp;`
 * must be listed. Escaped twice, so Postgres receives `\x01`, not the byte.
 */
const LOCATION_BREAKS = sql.raw(
  `'[\\x01-\\x2f\\x3a-\\x40\\x5b-\\x60\\x7b-\\x7f\\u00a0\\u00ab\\u00bb\\u00b7\\u2000-\\u206f\\u3000-\\u3004\\u3008-\\u3020\\u3030\\u303d-\\u303f]+'`,
);

/** `text` with each run of word breaks ({@link LOCATION_BREAKS}) turned into one space. */
export function locationWords(text: SQLWrapper): SQL {
  return sql`regexp_replace(${text}, ${LOCATION_BREAKS}, ' ', 'g')`;
}

/**
 * The words of a job's city, state and country, as `jobs_location_search_idx` indexes them. Best for
 * me's location lookup calls this too, so the two expressions can't drift apart. The punctuation is
 * replaced first because the parser reads `Atlanta/Remote` as a file path and `St.Louis` as a host
 * name. `||`, not `concat_ws`, which is not immutable.
 */
export function locationSearchVector(city: SQLWrapper, state: SQLWrapper, country: SQLWrapper): SQL {
  const joined = sql`coalesce(${city}, '') || ' ' || coalesce(${state}, '') || ' ' || coalesce(${country}, '')`;
  return sql`to_tsvector('simple', ${locationWords(joined)})`;
}

export const jobs = pgTable(
  "jobs",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    externalId: text("external_id").notNull().unique(),

    // Source
    site: text("site").notNull(),
    title: text("title").notNull(),

    // Company
    companyName: text("company_name"),
    companyUrl: text("company_url"),
    companyLogo: text("company_logo"),
    companyIndustry: text("company_industry"),
    companyNumEmployees: text("company_num_employees"),
    companyDescription: text("company_description"),

    // URLs
    jobUrl: text("job_url"),
    jobUrlDirect: text("job_url_direct"),
    applyUrl: text("apply_url"),

    // Location
    locationCity: text("location_city"),
    locationState: text("location_state"),
    locationCountry: text("location_country"),
    isRemote: boolean("is_remote").default(false),
    // WORK_MODES in @ever-hust/utils (the migrate image builds this package alone). Null until the
    // backfill reaches the row; read it through workModeOf. is_remote stays work_mode = 'remote'.
    workMode: text("work_mode").$type<"remote" | "hybrid" | "onsite" | "unknown">(),
    latitude: numeric("latitude"),
    longitude: numeric("longitude"),

    // Job details
    jobType: jsonb("job_type").$type<string[]>().default([]),
    description: text("description"),
    // True when `description` is the posting's full text; a later snippet or null never replaces it
    // (packages/triggers/src/ingest/job-store.ts, incomingGuarded). Null: unknown.
    descriptionComplete: boolean("description_complete"),
    skills: jsonb("skills").$type<string[]>().default([]),
    department: text("department"),
    team: text("team"),
    employmentType: text("employment_type"),
    jobLevel: text("job_level"),
    jobFunction: text("job_function"),

    // Compensation
    salaryMin: numeric("salary_min"),
    salaryMax: numeric("salary_max"),
    salaryCurrency: text("salary_currency"),
    salaryInterval: text("salary_interval"),
    salarySource: text("salary_source"),

    // Dates
    datePosted: timestamp("date_posted"),
    expiresAt: timestamp("expires_at"),

    // Corpus signals from the Ever Jobs API (spec #4 liveness / #7 legitimacy).
    // Opt-in on the upstream search; nullable here because most rows predate the
    // signal and Hust falls back to its own date/field heuristics when absent.
    liveness: text("liveness"), // "active" | "expired" | "uncertain"
    legitimacy: text("legitimacy"), // "verified" | "likely" | "uncertain"
    legitimacyReasons: jsonb("legitimacy_reasons").$type<string[]>(),

    // Ever Jobs' content hash of a posting (spec 01a D36); kept when a run sends none.
    postingFingerprint: text("posting_fingerprint"),

    // Raw API response
    rawData: jsonb("raw_data"),

    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("jobs_location_country_idx").on(table.locationCountry),
    index("jobs_is_remote_idx").on(table.isRemote),
    index("jobs_date_posted_idx").on(table.datePosted.desc()),
    index("jobs_site_idx").on(table.site),
    index("jobs_title_idx").on(table.title),
    index("jobs_company_name_idx").on(table.companyName),
    index("jobs_job_level_idx").on(table.jobLevel),
    index("jobs_salary_min_idx").on(table.salaryMin),
    index("jobs_lat_lng_idx").on(table.latitude, table.longitude),
    index("jobs_site_posting_fingerprint_idx")
      .on(table.site, table.postingFingerprint)
      .where(sql`${table.postingFingerprint} IS NOT NULL`),

    // GIN index on skills jsonb for array containment queries (@>, ?)
    index("jobs_skills_gin_idx").using(
      "gin",
      table.skills
    ),

    // GIN index for full-text search on title
    index("jobs_title_search_idx").using(
      "gin",
      sql`to_tsvector('english', ${table.title})`
    ),

    // Best for me's location term (locationSearchVector). In SEARCH_GIN_INDEXES, flushed after each sync batch.
    index("jobs_location_search_idx").using(
      "gin",
      locationSearchVector(table.locationCity, table.locationState, table.locationCountry)
    ),
  ]
);
