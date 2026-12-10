import { tool } from "ai";
import { z } from "zod";
import { db } from "@ever-hust/db";
import { jobs } from "@ever-hust/db";
import { and, eq, ilike, inArray, or, gte, lte, desc, sql, type SQL } from "drizzle-orm";
import { escapeIlike, jobListsAnySkill, jobListsAnySkillKey, jobMentionsTerms } from "@ever-hust/db";
import { normalizeSkill, skillAliases, textTermsOf, workModeOf } from "@ever-hust/utils";

/**
 * Jobs that list or mention any of `skills` or their synonyms (OR: someone asking for React and Vue
 * wants either). Most postings list no skills, so a skill also matches when the posting's text
 * mentions it. A skill with no letters or digits ("--") names nothing, so it filters nothing.
 */
export function skillsCondition(skills: string[]): SQL | undefined {
  const aliases = [...new Set(skills.flatMap(skillAliases))];
  if (aliases.length === 0) return undefined;
  const mentions = new Map(
    aliases
      .map(textTermsOf)
      .filter((terms): terms is string[] => terms !== null)
      .map((terms) => [terms.join("|"), terms] as const),
  );
  return or(
    jobListsAnySkillKey([...new Set(aliases.map(normalizeSkill))]),
    ...[...mentions.values()].map(jobMentionsTerms),
    jobListsAnySkill(aliases),
  );
}

const EXCERPT_CHARS = 300;
const EXCERPT_MAX_CHARS = EXCERPT_CHARS + 200;
// Bounds the link scan: the patterns backtrack quadratically on a run of unclosed brackets.
const EXCERPT_SCAN_CHARS = 2000;
// Link text holds no unescaped bracket, so a stray `[` never opens a match that runs to a later link.
const LINK_TEXT = String.raw`(?:\\.|[^\[\]\\])*`;
const HREF = String.raw`\((?:\\.|[^)\\])*\)`;
// An escape matches on its own, so no link starts at `\[`. A linked image `[![alt](img)](href)`, the one bracket
// Markdown nests in link text, has its own branch rather than a nested group (that backtracks for seconds on `[![![`).
const LINK = new RegExp(String.raw`\\.|\[!\[(${LINK_TEXT})\]${HREF}\]${HREF}|!?\[(${LINK_TEXT})\]${HREF}`, "g");
const HALF_LINK = new RegExp(String.raw`(?:\[!\[${LINK_TEXT}\]${HREF}|!?\[${LINK_TEXT})\]\((?:\\.|[^)\\])*$`);

/**
 * The first 300 characters of a Markdown description, so no half link reaches the model or the chat's job cards.
 * A link (escaped brackets in its text included) is kept whole while the excerpt stays within 500 characters; past
 * that only its text is kept, up to the 300th character, and the description after it fills the excerpt back to 300,
 * since a card calls a shorter description thin. A link the cut leaves unclosed is dropped. A bracket that opens no
 * link, escaped or not, stays as text.
 */
function excerptOf(description: string): string {
  if (description.length <= EXCERPT_CHARS) return description;
  const text = description.substring(0, EXCERPT_SCAN_CHARS);
  let excerpt = "";
  let pos = 0;
  for (const match of text.matchAll(LINK)) {
    const [whole, imageAlt, linkText] = match;
    if (whole.startsWith("\\")) continue; // an escaped character, not a link
    if (excerpt.length + match.index - pos >= EXCERPT_CHARS) break;
    excerpt += text.substring(pos, match.index);
    excerpt +=
      excerpt.length + whole.length <= EXCERPT_MAX_CHARS
        ? whole
        : (imageAlt ?? linkText ?? "").substring(0, EXCERPT_CHARS - excerpt.length);
    pos = match.index + whole.length;
  }
  excerpt += text.substring(pos, pos + Math.max(0, EXCERPT_CHARS - excerpt.length));
  return excerpt.replace(HALF_LINK, "") + "...";
}

export const searchJobsTool = tool({
  description:
    "Search for jobs based on keywords, location, remote preference, salary range, job type, and skills (jobs that list or mention them). Returns matching jobs from the database. Always use this when the user asks to find, search, or look for jobs.",
  inputSchema: z.object({
    keywords: z
      .string()
      .max(500)
      .optional()
      .describe("Search keywords for job title or description"),
    location: z
      .string()
      .max(200)
      .optional()
      .describe("City, state, or country to filter jobs by"),
    isRemote: z
      .boolean()
      .optional()
      .describe("Filter for remote jobs only"),
    // No "onsite": about 110 of 25,615 recent postings say on-site, so that filter would hide nearly every job.
    workModes: z
      .array(z.enum(["remote", "hybrid"]))
      .min(1)
      .max(2)
      .optional()
      .describe(
        "Only jobs whose posting states one of these work modes. Leaves out postings that don't state a work mode. Wins over isRemote.",
      ),
    jobType: z
      .enum(["fulltime", "parttime", "internship", "contract"])
      .optional()
      .describe("Type of employment"),
    salaryMin: z
      .number()
      .int()
      .min(0)
      .max(10_000_000)
      .optional()
      .describe("Minimum annual salary in USD"),
    salaryMax: z
      .number()
      .int()
      .min(0)
      .max(10_000_000)
      .optional()
      .describe("Maximum annual salary in USD"),
    skills: z
      .array(z.string().max(100))
      .max(20)
      .optional()
      .describe(
        "Jobs that list or mention any of these skills (in the title, listed skills or description), or their common synonyms (Postgres for PostgreSQL). A skill under 3 letters with no longer synonym (R, C) matches only listed skills; to find it in the text, put it in keywords.",
      ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .optional()
      .default(25)
      .describe("Number of results to return (max 50)"),
    offset: z
      .number()
      .int()
      .min(0)
      .max(10_000)
      .optional()
      .default(0)
      .describe("Offset for pagination (max 10000)"),
  }),
  execute: async (params) => {
    try {
    const conditions = [];

    if (params.keywords) {
      const kw = `%${escapeIlike(params.keywords)}%`;
      conditions.push(
        or(ilike(jobs.title, kw), ilike(jobs.description, kw))
      );
    }

    if (params.location) {
      const loc = `%${escapeIlike(params.location)}%`;
      conditions.push(
        or(
          ilike(jobs.locationCity, loc),
          ilike(jobs.locationState, loc),
          ilike(jobs.locationCountry, loc)
        )
      );
    }

    if (params.workModes) {
      // workModeOf in SQL: a row the backfill has not reached reads is_remote.
      const mode = sql`coalesce(${jobs.workMode}, case when ${jobs.isRemote} then 'remote' else 'unknown' end)`;
      conditions.push(inArray(mode, params.workModes));
    } else if (params.isRemote !== undefined) {
      conditions.push(eq(jobs.isRemote, params.isRemote));
    }

    if (params.jobType) {
      conditions.push(
        sql`${jobs.jobType}::jsonb @> ${JSON.stringify([params.jobType])}::jsonb`
      );
    }

    if (params.salaryMin !== undefined) {
      // Overlap: job's max salary must be at or above the user's minimum
      conditions.push(sql`${jobs.salaryMax}::numeric >= ${params.salaryMin}`);
    }

    if (params.salaryMax !== undefined) {
      // Overlap: job's min salary must be at or below the user's maximum
      conditions.push(sql`${jobs.salaryMin}::numeric <= ${params.salaryMax}`);
    }

    const skills = params.skills ? skillsCondition(params.skills) : undefined;
    if (skills) conditions.push(skills);

    const limit = Math.min(params.limit ?? 25, 50);

    const where = conditions.length > 0 ? and(...conditions) : undefined;

    // Run search and count queries in parallel for better performance
    const [results, countResult] = await Promise.all([
      db
        .select({
          id: jobs.id,
          externalId: jobs.externalId,
          title: jobs.title,
          companyName: jobs.companyName,
          companyLogo: jobs.companyLogo,
          companyUrl: jobs.companyUrl,
          jobUrl: jobs.jobUrl,
          applyUrl: jobs.applyUrl,
          locationCity: jobs.locationCity,
          locationState: jobs.locationState,
          locationCountry: jobs.locationCountry,
          isRemote: jobs.isRemote,
          workMode: jobs.workMode,
          jobType: jobs.jobType,
          salaryMin: jobs.salaryMin,
          salaryMax: jobs.salaryMax,
          salaryCurrency: jobs.salaryCurrency,
          salaryInterval: jobs.salaryInterval,
          description: jobs.description,
          skills: jobs.skills,
          site: jobs.site,
          datePosted: jobs.datePosted,
          expiresAt: jobs.expiresAt,
          jobLevel: jobs.jobLevel,
          companyIndustry: jobs.companyIndustry,
          // Corpus signals (spec #4 liveness / #7 legitimacy) — null when absent.
          liveness: jobs.liveness,
          // When a sync last saw the job; the job card reads it for "Not seen recently".
          updatedAt: jobs.updatedAt,
          legitimacy: jobs.legitimacy,
          legitimacyReasons: jobs.legitimacyReasons,
        })
        .from(jobs)
        .where(where)
        .orderBy(desc(jobs.datePosted))
        .limit(limit)
        .offset(params.offset ?? 0),
      db
        .select({ count: sql<number>`count(*)` })
        .from(jobs)
        .where(where),
    ]);

    // Truncate long descriptions to keep tool responses concise
    const jobResults = results.map((job) => ({
      ...job,
      // Never null: beside isRemote false, a null mode let the model read an unstated posting as on-site.
      workMode: workModeOf(job),
      description: job.description ? excerptOf(job.description) : null,
    }));

    const totalCount = Number(countResult[0]?.count ?? 0);

    return {
      jobs: jobResults,
      totalCount,
      limit,
      offset: params.offset ?? 0,
      hasMore: (params.offset ?? 0) + limit < totalCount,
    };
    } catch (err) {
      console.error("[search-jobs] execute failed:", err instanceof Error ? err.message : err);
      return { jobs: [], totalCount: 0, limit: 0, offset: 0, hasMore: false, error: "Something went wrong while searching for jobs. Please try again." };
    }
  },
});
