import type { JobFilters } from "@/components/canvas/filter-bar";

/** The filter bar's filters as query parameters, the same for "Recent" (`/api/jobs/search`) and Best for me. */
export function setFilterParams(params: URLSearchParams, filters: JobFilters): URLSearchParams {
  if (filters.keywords) params.set("keywords", filters.keywords);
  if (filters.location) params.set("location", filters.location);
  if (filters.isRemote) params.set("isRemote", "true");
  if (filters.jobType) params.set("jobType", filters.jobType);
  if (filters.salaryMin) params.set("salaryMin", String(filters.salaryMin));
  if (filters.salaryMax) params.set("salaryMax", String(filters.salaryMax));
  if (filters.postedWithin) params.set("postedWithin", String(filters.postedWithin));
  return params;
}

/** Best for me's next offset: the server leaves hidden jobs out, so count only the jobs still shown. */
export function bestForMeOffset(loaded: { id: number }[], hidden: ReadonlySet<number>): number {
  return loaded.filter((j) => !hidden.has(j.id)).length;
}

/** "Load more" for a list whose order can change between pages: skip jobs already shown. */
export function appendUnique<T extends { id: number }>(shown: T[], next: T[]): T[] {
  const seen = new Set(shown.map((j) => j.id));
  return [...shown, ...next.filter((j) => !seen.has(j.id))];
}

/**
 * Whether a first-page reload may replace the list: not once the user has loaded more pages
 * (it would drop them), nor while a Load more is in flight (the two would race), nor when the
 * filters changed while it was fetched (it holds the old filters' jobs).
 */
export function shouldApplyReload(s: {
  pageAtStart: number;
  pageNow: number;
  loadMorePending: boolean;
  filtersChanged: boolean;
}): boolean {
  return s.pageAtStart === 1 && s.pageNow === 1 && !s.loadMorePending && !s.filtersChanged;
}
