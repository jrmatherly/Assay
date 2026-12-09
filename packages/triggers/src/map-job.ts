import type { JobPostDto } from "@ever-hust/jobs-api";
import { decodeHtmlEntities } from "@ever-hust/utils";
import { deriveWorkMode } from "./work-mode";

/**
 * Map an API JobPostDto to our DB jobs schema.
 *
 * This is a pure transformation extracted from sync-jobs.ts for testability.
 * Handles null/undefined coalescing for every optional DTO field.
 */
export function mapJobToDb(dto: JobPostDto) {
  // A blank description is no description; its flag is unset with it (Ever Jobs: the flag is
  // "unset when the description is null").
  const description = dto.description?.trim() ? dto.description : null;
  // Some sources leave HTML entities in plain fields ("R&amp;D"). Never the description or the
  // company description: Markdown decodes those on render, and decoding here could turn
  // `&lt;script&gt;` text into markup.
  const title = decodeHtmlEntities(dto.title);
  const locationCity = decodeOrNull(dto.location?.city);
  const locationState = decodeOrNull(dto.location?.state);
  const locationCountry = decodeOrNull(dto.location?.country);
  const workMode = deriveWorkMode({
    workFromHomeType: dto.workFromHomeType,
    isRemote: dto.isRemote,
    title,
    locationText: [locationCity, locationState, locationCountry].filter(Boolean).join(", "),
    description,
  });
  return {
    externalId: dto.id,
    site: dto.site,
    title,
    companyName: decodeOrNull(dto.companyName),
    companyUrl: dto.companyUrl ?? null,
    companyLogo: absoluteHttpUrl(dto.companyLogo),
    jobUrl: dto.jobUrl ?? null,
    jobUrlDirect: dto.jobUrlDirect ?? null,
    applyUrl: dto.applyUrl ?? null,
    locationCity,
    locationState,
    locationCountry,
    // Upstream stores dto.isRemote ?? false; sources default it to false, so it proved nothing.
    workMode,
    isRemote: workMode === "remote",
    jobType: dto.jobType ?? [],
    salaryMin: safeNumericString(dto.compensation?.minAmount),
    salaryMax: safeNumericString(dto.compensation?.maxAmount),
    salaryCurrency: dto.compensation?.currency ?? null,
    salaryInterval: dto.compensation?.interval ?? null,
    description,
    descriptionComplete: description === null ? null : (dto.descriptionComplete ?? null),
    postingFingerprint: dto.postingFingerprint ?? null,
    skills: dto.skills ?? [],
    department: decodeOrNull(dto.department),
    team: decodeOrNull(dto.team),
    employmentType: dto.employmentType ?? null,
    // Contract v1 C7: the deterministic Ever Jobs classification wins over the source's own
    // free-text level — except "unknown", which defers to whatever the source said.
    jobLevel: resolveJobLevel(dto),
    jobFunction: dto.jobFunction ?? null,
    companyIndustry: decodeOrNull(dto.companyIndustry),
    companyNumEmployees: dto.companyNumEmployees ?? null,
    companyDescription: dto.companyDescription ?? null,
    datePosted: safeDate(dto.datePosted),
    expiresAt: safeDate(dto.expiresAt),
    // Corpus signals (spec #4 / #7) — opt-in upstream; null when the source omits them.
    liveness: dto.liveness?.state ?? null,
    legitimacy: dto.legitimacy?.state ?? null,
    legitimacyReasons: dto.legitimacy?.reasons ?? null,
    rawData: dto as unknown as Record<string, unknown>,
    updatedAt: new Date(),
  };
}

/**
 * `job_level` for a DTO: `careerLevel.level` (contract v1 C7) when present and informative,
 * else the source `jobLevel`, else null. `careerLevel` and `dedupKey` themselves stay in
 * `raw_data` (the DTO is stored verbatim).
 */
export function resolveJobLevel(dto: Pick<JobPostDto, "careerLevel" | "jobLevel">): string | null {
  const classified = dto.careerLevel?.level?.trim().toLowerCase();
  if (classified && classified !== "unknown") return classified;
  return dto.jobLevel ?? null;
}

function decodeOrNull(value: string | undefined | null): string | null {
  return value == null ? null : decodeHtmlEntities(value);
}

/** Convert a number to string for PostgreSQL numeric columns, returning null for NaN/Infinity/negative/undefined. */
function safeNumericString(value: number | undefined | null): string | null {
  if (value == null || !Number.isFinite(value) || value < 0) return null;
  return value.toString();
}

/** Parse a date string, returning null for invalid or unparseable dates. */
function safeDate(value: string | undefined | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

/**
 * Search terms used for job sync rotation.
 * Exported for validation testing.
 */
export const SEARCH_TERMS = [
  // Engineering
  "software engineer",
  "frontend developer",
  "backend developer",
  "full stack developer",
  "mobile developer",
  "devops engineer",
  "site reliability engineer",
  "platform engineer",
  "cloud engineer",
  "security engineer",
  "embedded engineer",
  "QA engineer",
  // Data & AI
  "data scientist",
  "data engineer",
  "machine learning engineer",
  "AI engineer",
  "data analyst",
  "business intelligence analyst",
  // Product & Design
  "product manager",
  "product designer",
  "UX designer",
  "UI designer",
  "UX researcher",
  "graphic designer",
  // Leadership
  "engineering manager",
  "VP of engineering",
  "CTO",
  "technical lead",
  "director of product",
  // Business & Operations
  "marketing manager",
  "sales engineer",
  "solutions architect",
  "technical writer",
  "project manager",
  "scrum master",
  // Emerging
  "blockchain developer",
  "web3 engineer",
  "AR/VR developer",
  "robotics engineer",
  "computer vision engineer",
  // Early career — internships, new grad, entry level (many boards only surface these for an
  // explicit keyword)
  "software engineer intern",
  "software engineering internship",
  "new grad software engineer",
  "entry level software engineer",
  "junior software engineer",
  "machine learning intern",
  "data science intern",
  "AI engineer new grad",
  "research scientist intern",
  // Quantitative finance
  "quantitative researcher",
  "quantitative trader",
  "quantitative trader intern",
  "quantitative developer",
  "quantitative analyst",
];

/** An image source must be an absolute http(s) URL; cryptojobslist sends the text "null". */
function absoluteHttpUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}
