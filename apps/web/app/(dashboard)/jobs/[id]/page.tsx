import { APP_NAME, WORK_MODE_LABELS, workModeOf } from "@ever-hust/utils";
import { cache } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db, jobs } from "@ever-hust/db";
import { eq } from "drizzle-orm";
import { Badge } from "@ever-hust/ui/badge";
import { Button } from "@ever-hust/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@ever-hust/ui/card";
import { Separator } from "@ever-hust/ui/separator";
import { ExternalLink, MapPin, Clock, DollarSign, FileText } from "lucide-react";
import { FavoriteButton } from "@/components/jobs/favorite-button";
import { JobDescription } from "@/components/jobs/job-description";
import { JobLocationMap } from "@/components/jobs/job-location-map";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { formatSalary, formatLocation, timeAgo } from "@/lib/format-date";
import { safeExternalUrl, safeImageUrl } from "@/lib/safe-url";
import { getSessionUser } from "@/lib/get-session-user";
import { loadSavedEvaluation } from "@/lib/saved-evaluation";
import { CompanyLogo } from "@/components/shared/company-logo";
import { companySlug } from "@/lib/company-slug";
import { parsePositiveIntId } from "@/lib/id-param";
import { JobSource } from "@/components/canvas/job-source";
import { SavedEvaluationSection } from "@/components/canvas/saved-evaluation";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Long-form date for the job detail page, e.g. "January 15, 2025".
 * Different from the shared `formatDate` (which uses short month).
 */
function formatLongDate(date: Date | string | null) {
  if (!date) return null;
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

// ---------------------------------------------------------------------------
// Cached query — React `cache()` deduplicates this across generateMetadata
// and the page component within the same request, avoiding a redundant DB hit.
// ---------------------------------------------------------------------------

const getJob = cache(async (jobId: number) => {
  const result = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  return result[0] ?? null;
});

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

type PageProps = { params: Promise<{ id: string }> };

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { id } = await params;
  const jobId = parsePositiveIntId(id);
  if (jobId === null) return { title: "Job Not Found" };

  const job = await getJob(jobId);
  if (!job) return { title: "Job Not Found" };

  const company = job.companyName ?? "Unknown Company";
  return {
    title: `${job.title} at ${company}`,
    description: `View the job listing for ${job.title} at ${company} on ${APP_NAME}.`,
  };
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default async function JobDetailPage({ params }: PageProps) {
  const { id } = await params;
  // jobs.id is a Postgres integer: 1.5, Infinity or 2147483648 would fail in the query (the error
  // page instead of "Job Not Found"), and 1e3 would open job 1000.
  const jobId = parsePositiveIntId(id);

  if (jobId === null) {
    notFound();
  }

  // getSessionUser never throws (a failed check is signed out), so it can run beside the job read.
  const userRead = getSessionUser();
  const job = await getJob(jobId);

  if (!job) {
    notFound();
  }

  const salary = formatSalary(
    job.salaryMin,
    job.salaryMax,
    job.salaryCurrency,
    job.salaryInterval,
    "full"
  );
  const location = formatLocation(
    job.locationCity,
    job.locationState,
    job.locationCountry
  );
  const postedDate = formatLongDate(job.datePosted);
  const postedAgo = timeAgo(job.datePosted);
  const safeLogo = safeImageUrl(job.companyLogo);
  const companyLink = safeExternalUrl(job.companyUrl);
  const listingLink = safeExternalUrl(job.jobUrl);
  const workMode = workModeOf(job);
  const user = await userRead;
  // A failed read leaves the page without the evaluation rather than failing it.
  const savedEvaluation = user
    ? await loadSavedEvaluation(user.id, jobId).catch((err: unknown) => {
        console.error("[jobs/[id]] saved evaluation read failed:", err instanceof Error ? err.message : err);
        return null;
      })
    : null;
  const applyLink = safeExternalUrl(job.applyUrl) ?? safeExternalUrl(job.jobUrl) ?? safeExternalUrl(job.jobUrlDirect) ?? null;
  // Mini-map coordinates — only render a map when the location is actually known.
  const lat = job.latitude != null ? Number(job.latitude) : null;
  const lng = job.longitude != null ? Number(job.longitude) : null;
  const hasCoords = lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng);
  // A country or state alone puts the pin at its centre at street zoom, which shows nothing useful.
  const showMap = hasCoords && !!job.locationCity;

  const hasJobDetails =
    (job.jobType && job.jobType.length > 0) ||
    job.jobLevel ||
    workMode !== "unknown" ||
    job.department ||
    job.team ||
    job.employmentType ||
    job.jobFunction ||
    salary ||
    location ||
    postedDate;

  // Build JSON-LD structured data for SEO (Google for Jobs)
  const jsonLd = {
    "@context": "https://schema.org/",
    "@type": "JobPosting",
    title: job.title,
    description: job.description ?? "",
    datePosted: job.datePosted
      ? new Date(job.datePosted).toISOString()
      : new Date(job.createdAt).toISOString(),
    ...(job.expiresAt
      ? { validThrough: new Date(job.expiresAt).toISOString() }
      : {}),
    hiringOrganization: {
      "@type": "Organization",
      name: job.companyName ?? "Unknown",
      ...(companyLink ? { sameAs: companyLink } : {}),
      ...(safeLogo ? { logo: safeLogo } : {}),
    },
    jobLocation: {
      "@type": "Place",
      address: {
        "@type": "PostalAddress",
        ...(job.locationCity ? { addressLocality: job.locationCity } : {}),
        ...(job.locationState ? { addressRegion: job.locationState } : {}),
        ...(job.locationCountry ? { addressCountry: job.locationCountry } : {}),
      },
    },
    ...(job.isRemote
      ? { jobLocationType: "TELECOMMUTE" }
      : {}),
    ...(job.employmentType
      ? { employmentType: job.employmentType.toUpperCase().replace(/ /g, "_") }
      : {}),
    ...(job.salaryMin || job.salaryMax
      ? {
          baseSalary: {
            "@type": "MonetaryAmount",
            currency: job.salaryCurrency ?? "USD",
            value: {
              "@type": "QuantitativeValue",
              ...(job.salaryMin && Number.isFinite(Number(job.salaryMin)) ? { minValue: Number(job.salaryMin) } : {}),
              ...(job.salaryMax && Number.isFinite(Number(job.salaryMax)) ? { maxValue: Number(job.salaryMax) } : {}),
              unitText:
                job.salaryInterval === "yearly"
                  ? "YEAR"
                  : job.salaryInterval === "monthly"
                    ? "MONTH"
                    : job.salaryInterval === "hourly"
                      ? "HOUR"
                      : "YEAR",
            },
          },
        }
      : {}),
    ...(applyLink ? { directApply: true } : {}),
  };

  return (
    <>
      {/* Escape closing script tags in JSON-LD to prevent XSS via crafted
          job data (e.g. a description containing "</script>"). */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <div className="flex flex-1 flex-col overflow-y-auto">
      <div className="@container mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
        <Breadcrumbs overrideLabel={job.title} className="mb-6" />

        {/* Header */}
        <header className="flex items-start gap-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-background">
            <CompanyLogo src={job.companyLogo} name={job.companyName} className="h-10 w-10 text-xl" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold leading-tight tracking-tight sm:text-3xl">
              {job.title}
            </h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
              {job.companyName ? (
                <Link
                  href={`/companies/${companySlug(job.companyName)}`}
                  className="font-medium text-foreground hover:underline"
                >
                  {job.companyName}
                </Link>
              ) : (
                <span>Company not specified</span>
              )}
              {location && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                  {location}
                </span>
              )}
              {postedAgo && (
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                  Posted {postedAgo}
                </span>
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {workMode === "remote" && (
                <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  Remote
                </Badge>
              )}
              {workMode === "hybrid" && <Badge variant="secondary">Hybrid</Badge>}
              {job.jobType?.map((type, i) => (
                <Badge key={`${type}-${i}`} variant="secondary" className="capitalize">
                  {type}
                </Badge>
              ))}
              {job.jobLevel && (
                <Badge variant="secondary" className="capitalize">{job.jobLevel}</Badge>
              )}
              {salary && (
                <Badge variant="outline" className="font-semibold">
                  <DollarSign className="h-3 w-3" aria-hidden="true" />
                  {salary}
                </Badge>
              )}
            </div>
          </div>
        </header>

        {/* Sized by the page's own width (a container query), since the chat panel beside it
            narrows the page whatever the window's width. Narrow: actions and details first, in
            DOM order. Wide: a right column that stays in view while the description scrolls. */}
        <div className="mt-6 grid gap-6 @4xl:grid-cols-[minmax(0,1fr)_20rem] @4xl:items-start">
          <aside className="space-y-4 @4xl:sticky @4xl:top-6 @4xl:col-start-2 @4xl:row-start-1 @4xl:max-h-[calc(100dvh-3rem)] @4xl:overflow-y-auto">
            <Card className="gap-0 py-0">
              <CardContent className="space-y-2 p-4">
                {applyLink && (
                  <Button size="lg" className="w-full" asChild>
                    <a href={applyLink} target="_blank" rel="noopener noreferrer">
                      <span>
                        Apply on <span className="capitalize">{job.site}</span>
                      </span>
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
                    </a>
                  </Button>
                )}
                <div className="flex gap-2">
                  <Button variant="outline" className="h-10 flex-1" asChild>
                    <Link href={`/dashboard?job=${job.id}`}>
                      <FileText className="h-4 w-4" aria-hidden="true" />
                      Cover letter
                    </Link>
                  </Button>
                  <FavoriteButton jobId={job.id} />
                </div>
              </CardContent>
            </Card>

            <Card className="gap-0 py-0">
              <CardContent className="p-4">
                <h2 className="mb-3 text-base font-semibold">Details</h2>
                {hasJobDetails ? (
                  <dl className="space-y-3 text-sm [&_dt]:text-xs [&_dt]:font-medium [&_dt]:uppercase [&_dt]:tracking-wider [&_dt]:text-muted-foreground [&_dd]:mt-0.5">
                    {job.jobLevel && (
                      <div>
                        <dt>Experience level</dt>
                        <dd className="capitalize">{job.jobLevel}</dd>
                      </div>
                    )}
                    {workMode !== "unknown" && (
                      <div>
                        <dt>Work mode</dt>
                        <dd>{WORK_MODE_LABELS[workMode]}</dd>
                      </div>
                    )}
                    {job.jobType && job.jobType.length > 0 && (
                      <div>
                        <dt>Job type</dt>
                        <dd className="capitalize">{job.jobType.join(", ")}</dd>
                      </div>
                    )}
                    {job.employmentType && (
                      <div>
                        <dt>Employment type</dt>
                        <dd className="capitalize">{job.employmentType}</dd>
                      </div>
                    )}
                    {job.department && (
                      <div>
                        <dt>Department</dt>
                        <dd>{job.department}</dd>
                      </div>
                    )}
                    {job.team && (
                      <div>
                        <dt>Team</dt>
                        <dd>{job.team}</dd>
                      </div>
                    )}
                    {job.jobFunction && (
                      <div>
                        <dt>Function</dt>
                        <dd className="capitalize">{job.jobFunction}</dd>
                      </div>
                    )}
                    {salary && (
                      <div>
                        <dt>Salary</dt>
                        <dd>{salary}</dd>
                      </div>
                    )}
                    {location && (
                      <div>
                        <dt>Location</dt>
                        <dd>{location}</dd>
                      </div>
                    )}
                    {postedDate && (
                      <div>
                        <dt>Posted</dt>
                        <dd>
                          {postedDate}
                          {postedAgo && <span className="text-muted-foreground"> · {postedAgo}</span>}
                        </dd>
                      </div>
                    )}
                  </dl>
                ) : (
                  <p className="text-sm italic text-muted-foreground">
                    No details given. Check the original listing.
                  </p>
                )}
                {showMap && (
                  <JobLocationMap latitude={lat!} longitude={lng!} title={job.title} label={location} />
                )}

                <Separator className="my-4" />

                {job.companyName && (
                  <div className="flex items-center gap-3">
                    <div aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-background">
                      <CompanyLogo src={job.companyLogo} name={job.companyName} className="h-8 w-8 text-sm" />
                    </div>
                    <div className="min-w-0 text-sm">
                      <Link
                        href={`/companies/${companySlug(job.companyName)}`}
                        className="font-medium hover:underline"
                      >
                        {job.companyName}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        {[job.companyIndustry, job.companyNumEmployees && `${job.companyNumEmployees} employees`]
                          .filter(Boolean)
                          .join(" · ")}
                        {companyLink && (
                          <>
                            {job.companyIndustry || job.companyNumEmployees ? " · " : null}
                            <a
                              href={companyLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 hover:text-foreground"
                            >
                              Website
                              <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            </a>
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                )}
                {job.companyDescription && (
                  <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                    {job.companyDescription}
                  </p>
                )}

                <p className="mt-3 text-xs text-muted-foreground">
                  Listed on <span className="capitalize"><JobSource site={job.site} /></span>
                  {listingLink && (
                    <>
                      {" · "}
                      <a
                        href={listingLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 hover:text-foreground"
                      >
                        View original listing
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </>
                  )}
                </p>
              </CardContent>
            </Card>
          </aside>

          <div className="min-w-0 space-y-6 @4xl:col-start-1 @4xl:row-start-1">
            <SavedEvaluationSection evaluation={savedEvaluation} />

            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Job description</CardTitle>
              </CardHeader>
              <CardContent>
                {job.description ? (
                  <JobDescription content={job.description} className="sm:prose-base" />
                ) : (
                  <p className="text-sm text-muted-foreground italic">
                    No description available for this position. Visit the
                    original listing for more details.
                  </p>
                )}
              </CardContent>
            </Card>

            {job.skills && job.skills.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Skills &amp; technologies</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex flex-wrap gap-2">
                    {job.skills.map((skill, i) => (
                      <Badge key={`${skill}-${i}`} variant="secondary" className="px-3 py-1 text-sm">
                        {skill}
                      </Badge>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </div>
    </div>
    </>
  );
}
