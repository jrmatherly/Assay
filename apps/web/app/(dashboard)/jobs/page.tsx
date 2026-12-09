"use client";

import { useEffect, useCallback, useLayoutEffect, useState, useRef, useMemo } from "react";
import { useRouter } from "next/navigation";
import { JobsCanvas } from "@/components/canvas/jobs-canvas";
import type { JobCardData } from "@/components/canvas/job-card";
import type { JobFilters } from "@/components/canvas/filter-bar";
import { useFavorites } from "@/hooks/use-favorites";
import { useHiddenJobs } from "@/hooks/use-hidden-jobs";
import { useAutoEvaluate } from "@/hooks/use-auto-evaluate";
import type { ScoredRow } from "@/lib/auto-evaluate";
import { appendUnique, bestForMeOffset, setFilterParams, shouldApplyReload } from "@/lib/job-list";
import { toast } from "sonner";

type JobPage = {
  jobs: JobCardData[];
  total: number;
  hasMore: boolean;
  profileEmpty?: boolean;
  autoEvaluate?: boolean;
};

const EMPTY_PROFILE_NOTE = {
  text: "Add skills and preferences to your profile to rank these jobs.",
  href: "/profile",
};

export default function JobsPage() {
  const router = useRouter();
  const { favoritedJobIds, toggleFavorite } = useFavorites();
  const { hiddenJobIds, hideJob } = useHiddenJobs();
  const [jobs, setJobs] = useState<JobCardData[]>([]);
  const [filters, setFilters] = useState<JobFilters>({});
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [sortMode, setSortMode] = useState<"recent" | "best_for_me">("recent");
  // Best for me's "Scored only": just the jobs the user has evaluated.
  const [scoredOnly, setScoredOnly] = useState(false);
  // From the Best for me list: the profile has nothing to rank by.
  const [profileEmpty, setProfileEmpty] = useState(false);
  // From the Best for me list: Settings → "Score my top jobs automatically" is on.
  const [autoEvaluate, setAutoEvaluate] = useState(false);
  const loadMoreAbortRef = useRef<AbortController | null>(null);
  const pageRef = useRef(1);

  // Filter out hidden jobs from the displayed list
  const visibleJobs = useMemo(
    () => jobs.filter((job) => !hiddenJobIds.has(job.id)),
    [jobs, hiddenJobIds]
  );

  // The first page of a list, shown in place of what is there. The initial load and the
  // automatic-scoring poll both apply through this.
  const showFirstPage = useCallback((data: JobPage) => {
    setJobs(data.jobs);
    setProfileEmpty(data.profileEmpty === true);
    setAutoEvaluate(data.autoEvaluate === true);
    setTotalCount(data.total);
    setHasMore(data.hasMore);
    pageRef.current = 1;
  }, []);

  // Load jobs on mount and when filters change
  useEffect(() => {
    const controller = new AbortController();
    async function loadJobs() {
      setIsLoading(true);
      try {
        let data: JobPage;
        if (sortMode === "best_for_me") {
          data = await fetchBestForMe(controller.signal, filters, scoredOnly);
        } else {
          const params = setFilterParams(new URLSearchParams({ page: "1", limit: "25" }), filters);
          const res = await fetch(`/api/jobs/search?${params.toString()}`, { signal: controller.signal });
          if (!res.ok) throw new Error("Failed to load jobs");
          data = (await res.json()) as JobPage;
        }
        if (!controller.signal.aborted) showFirstPage(data);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        toast.error("Failed to load jobs. Please try again.");
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }
    loadJobs();
    return () => controller.abort();
  }, [filters, sortMode, scoredOnly, showFirstPage]);

  const jobsRef = useRef(jobs);
  const hiddenRef = useRef(hiddenJobIds);
  const filtersRef = useRef(filters);
  useLayoutEffect(() => {
    jobsRef.current = jobs;
    hiddenRef.current = hiddenJobIds;
    filtersRef.current = filters;
  });
  const { note: scoringNote } = useAutoEvaluate({
    // Off under "Scored only": the jobs it starts are unscored, so never on that list.
    active: sortMode === "best_for_me" && autoEvaluate && !scoredOnly,
    // Done once each job is scored or no longer on the reloaded first page (it scored below it,
    // or was hidden).
    isScored: (ids, rows) =>
      ids.every((id) => {
        const row = rows.find((j) => j.id === id);
        return !row || Boolean(row.fitBand);
      }),
    // Reloads the first page with no toast. Null once the user loaded more pages, which a reload
    // would drop, so the run ends.
    onProgress: async (signal) => {
      const pageAtStart = pageRef.current;
      if (pageAtStart > 1) return null;
      const filtersAtStart = filtersRef.current;
      const data = await fetchBestForMe(signal, filtersAtStart, false);
      const apply = shouldApplyReload({
        pageAtStart,
        pageNow: pageRef.current,
        loadMorePending: loadMoreAbortRef.current !== null,
        filtersChanged: filtersRef.current !== filtersAtStart,
      });
      if (signal.aborted) return null;
      if (apply) {
        showFirstPage(data);
        return scoredRows(data.jobs);
      }
      // Skipped for a Load more in flight or changed filters: check what is shown, so the next
      // poll tries again.
      return pageRef.current > 1 ? null : scoredRows(jobsRef.current);
    },
  });

  // Abort any pending load-more request on unmount
  useEffect(() => {
    return () => loadMoreAbortRef.current?.abort();
  }, []);

  const handleLoadMore = useCallback(async () => {
    loadMoreAbortRef.current?.abort();
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;

    const nextPage = pageRef.current + 1;
    setIsLoading(true);
    try {
      let endpoint: string;
      if (sortMode === "best_for_me") {
        const offset = String(bestForMeOffset(jobsRef.current, hiddenRef.current));
        endpoint = bestForMeUrl({ limit: "25", offset }, filters, scoredOnly);
      } else {
        const params = setFilterParams(new URLSearchParams({ page: String(nextPage), limit: "25" }), filters);
        endpoint = `/api/jobs/search?${params.toString()}`;
      }

      const res = await fetch(endpoint, {
        signal: controller.signal,
      });
      if (res.ok) {
        const data = (await res.json()) as JobPage;
        if (!controller.signal.aborted) {
          // Best for me can reorder between pages (a job scored meanwhile moves up).
          setJobs((prev) => appendUnique(prev, data.jobs));
          setHasMore(data.hasMore);
          pageRef.current = nextPage;
        }
      } else {
        toast.error("Failed to load more jobs.");
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      toast.error("Failed to load more jobs");
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
      // No longer pending, so the scoring poll may reload again.
      if (loadMoreAbortRef.current === controller) loadMoreAbortRef.current = null;
    }
  }, [filters, sortMode, scoredOnly]);

  const handleSortModeChange = useCallback((mode: "recent" | "best_for_me") => {
    pageRef.current = 1;
    loadMoreAbortRef.current?.abort();
    setSortMode(mode);
  }, []);

  const handleScoredOnlyChange = useCallback((on: boolean) => {
    pageRef.current = 1;
    loadMoreAbortRef.current?.abort();
    setScoredOnly(on);
  }, []);

  const handleViewDetails = useCallback(
    (jobId: number) => {
      router.push(`/jobs/${jobId}`);
    },
    [router]
  );

  const handleFiltersChange = useCallback((newFilters: JobFilters) => {
    pageRef.current = 1;
    loadMoreAbortRef.current?.abort();
    setFilters(newFilters);
  }, []);

  return (
    <JobsCanvas
      jobs={visibleJobs}
      filters={filters}
      totalCount={totalCount}
      isLoading={isLoading}
      hasMore={hasMore}
      favoritedJobIds={favoritedJobIds}
      onFiltersChange={handleFiltersChange}
      onLoadMore={handleLoadMore}
      onFavorite={toggleFavorite}
      onViewDetails={handleViewDetails}
      onHideJob={hideJob}
      sortMode={sortMode}
      onSortModeChange={handleSortModeChange}
      scoredOnly={scoredOnly}
      onScoredOnlyChange={handleScoredOnlyChange}
      bestForMeNote={profileEmpty ? EMPTY_PROFILE_NOTE : scoringNote ? { text: scoringNote } : null}
    />
  );
}

function bestForMeUrl(page: Record<string, string>, filters: JobFilters, scoredOnly: boolean): string {
  const params = setFilterParams(new URLSearchParams(page), filters);
  if (scoredOnly) params.set("scoredOnly", "true");
  return `/api/user/recommended-jobs?${params}`;
}

async function fetchBestForMe(signal: AbortSignal, filters: JobFilters, scoredOnly: boolean): Promise<JobPage> {
  const res = await fetch(bestForMeUrl({ limit: "25" }, filters, scoredOnly), { signal });
  if (!res.ok) throw new Error("Failed to load jobs");
  return (await res.json()) as JobPage;
}

function scoredRows(jobs: JobCardData[]): ScoredRow[] {
  return jobs.map((j) => ({ id: j.id, fitBand: j.fitBand ?? null }));
}
