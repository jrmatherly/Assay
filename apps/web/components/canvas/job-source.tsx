"use client";

/**
 * A job's source, as plain text. Adzuna jobs link to adzuna.com: its free API tier lets a site
 * show its jobs to other people only with that label on each job. The click doesn't reach a
 * clickable card around it.
 */
export function JobSource({ site }: { site: string }) {
  if (site.trim().toLowerCase() !== "adzuna") return <>{site}</>;
  return (
    <a
      href="https://www.adzuna.com/"
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Adzuna (opens in new tab)"
      className="underline underline-offset-2"
      onClick={(e) => e.stopPropagation()}
    >
      Adzuna
    </a>
  );
}
