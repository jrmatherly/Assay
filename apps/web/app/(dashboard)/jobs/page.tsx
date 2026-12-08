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
import { appendUnique, bestForMeOffset, shouldApplyReload } from "@/lib/job-list";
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
          // Personalised ranking by the user's fit scores (spec #3); filters don't apply.
          data = await fetchBestForMe(controller.signal);
        } else {
          const params = new URLSearchParams({ page: "1", limit: "25" });
          if (filters.keywords) params.set("keywords", filters.keywords);
          if (filters.location) params.set("location", filters.location);
          if (filters.isRemote) params.set("isRemote", "true");
          if (filters.jobType) params.set("jobType", filters.jobType);
          if (filters.salaryMin) params.set("salaryMin", String(filters.salaryMin));
          if (filters.salaryMax) params.set("salaryMax", String(filters.salaryMax));
          if (filters.postedWithin) params.set("postedWithin", String(filters.postedWithin));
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
  }, [filters, sortMode, showFirstPage]);

  const jobsRef = useRef(jobs);
  const hiddenRef = useRef(hiddenJobIds);
  useLayoutEffect(() => {
    jobsRef.current = jobs;
    hiddenRef.current = hiddenJobIds;
  });
  const { note: scoringNote } = useAutoEvaluate({
    active: sortMode === "best_for_me" && autoEvaluate,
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
      const data = await fetchBestForMe(signal);
      const apply = shouldApplyReload({
        pageAtStart,
        pageNow: pageRef.current,
        loadMorePending: loadMoreAbortRef.current !== null,
      });
      if (signal.aborted) return null;
      if (apply) {
        showFirstPage(data);
        return scoredRows(data.jobs);
      }
      // Skipped for a Load more in flight: check what is shown, so the next poll tries again.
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
        endpoint = `/api/user/recommended-jobs?limit=25&offset=${bestForMeOffset(jobsRef.current, hiddenRef.current)}`;
      } else {
        const params = new URLSearchParams({ page: String(nextPage), limit: "25" });
        if (filters.keywords) params.set("keywords", filters.keywords);
        if (filters.location) params.set("location", filters.location);
        if (filters.isRemote) params.set("isRemote", "true");
        if (filters.jobType) params.set("jobType", filters.jobType);
        if (filters.salaryMin) params.set("salaryMin", String(filters.salaryMin));
        if (filters.salaryMax) params.set("salaryMax", String(filters.salaryMax));
        if (filters.postedWithin) params.set("postedWithin", String(filters.postedWithin));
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
  }, [filters, sortMode]);

  const handleSortModeChange = useCallback((mode: "recent" | "best_for_me") => {
    pageRef.current = 1;
    loadMoreAbortRef.current?.abort();
    setSortMode(mode);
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
      bestForMeNote={profileEmpty ? EMPTY_PROFILE_NOTE : scoringNote ? { text: scoringNote } : null}
    />
  );
}

async function fetchBestForMe(signal: AbortSignal): Promise<JobPage> {
  const res = await fetch("/api/user/recommended-jobs?limit=25", { signal });
  if (!res.ok) throw new Error("Failed to load jobs");
  return (await res.json()) as JobPage;
}

function scoredRows(jobs: JobCardData[]): ScoredRow[] {
  return jobs.map((j) => ({ id: j.id, fitBand: j.fitBand ?? null }));
}
