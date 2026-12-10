"use client";

import { useState, useRef, useCallback, useMemo, useEffect, memo } from "react";
import { Briefcase, Loader2, GitCompareArrows, X, SearchX, List, Map, LayoutGrid, Sparkles, Target } from "lucide-react";
import { BestForMeNote, type BestForMeNoteData } from "./best-for-me-note";
import { Button } from "@ever-hust/ui/button";
import { Badge } from "@ever-hust/ui/badge";
import { JobCard, type JobCardData } from "./job-card";
import { JobCardSkeletonList } from "./job-card-skeleton";
import { FilterBar, type JobFilters } from "./filter-bar";
import { JobCompareDialog } from "./job-compare-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { GoogleMapView } from "./google-map-view";
import { MAX_COMPARE_JOBS } from "@/lib/constants";
import { TopBarActions } from "@/components/layout/mobile-top-bar";

/** Returns true if any filter field has a non-empty value. */
function hasActiveFilters(filters: JobFilters): boolean {
  return !!(
    filters.keywords ||
    filters.location ||
    filters.isRemote ||
    filters.jobType ||
    (filters.salaryMin != null && filters.salaryMin > 0) ||
    (filters.salaryMax != null && filters.salaryMax > 0) ||
    (filters.postedWithin != null && filters.postedWithin > 0) ||
    (filters.skills && filters.skills.length > 0)
  );
}

/** The results count; the phone top bar shows it without "Showing". */
function JobsCount({ shown, total, isLoading, inBar }: { shown: number; total: number; isLoading: boolean; inBar: boolean }) {
  return (
    <p className={inBar ? "min-w-0 truncate text-xs text-muted-foreground" : "text-xs text-muted-foreground"} aria-live="polite" aria-atomic="true">
      {total > 0 ? (
        <>
          {inBar ? "" : "Showing "}
          {shown.toLocaleString()} of {total.toLocaleString()} jobs
        </>
      ) : isLoading ? (
        "Searching..."
      ) : (
        "No jobs found"
      )}
    </p>
  );
}

function CompareToggle({ isCompareMode, onToggle }: { isCompareMode: boolean; onToggle: () => void }) {
  return (
    <Button
      variant={isCompareMode ? "secondary" : "ghost"}
      size="sm"
      className="h-7 shrink-0 gap-1.5 text-xs"
      onClick={onToggle}
      aria-pressed={isCompareMode}
      aria-label={isCompareMode ? "Exit compare mode" : "Enter compare mode"}
    >
      {isCompareMode ? (
        <>
          <X className="h-3 w-3" aria-hidden="true" />
          Cancel
        </>
      ) : (
        <>
          <GitCompareArrows className="h-3 w-3" aria-hidden="true" />
          Compare
        </>
      )}
    </Button>
  );
}

interface JobsCanvasProps {
  jobs: JobCardData[];
  filters: JobFilters;
  totalCount: number;
  isLoading: boolean;
  hasMore: boolean;
  favoritedJobIds: Set<number>;
  isCompareMode?: boolean;
  selectedJobIds?: Set<number>;
  onFiltersChange: (filters: JobFilters) => void;
  onLoadMore: () => void;
  onFavorite: (jobId: number) => void;
  onViewDetails: (jobId: number) => void;
  onToggleCompareMode?: () => void;
  onToggleJobCompare?: (jobId: number) => void;
  onHideJob?: (jobId: number) => void;
  /** Optional personalised-sort control (spec #3). When provided, a "Best for me" toggle renders. */
  sortMode?: "recent" | "best_for_me";
  onSortModeChange?: (mode: "recent" | "best_for_me") => void;
  /** A line above the Best for me list (an empty profile, automatic scoring). */
  bestForMeNote?: BestForMeNoteData | null;
  /** Best for me's "Scored only" toggle; it renders when `onScoredOnlyChange` is given. */
  scoredOnly?: boolean;
  onScoredOnlyChange?: (on: boolean) => void;
}

export const JobsCanvas = memo(function JobsCanvas({
  jobs,
  filters,
  totalCount,
  isLoading,
  hasMore,
  favoritedJobIds,
  isCompareMode: controlledCompareMode,
  selectedJobIds: controlledSelectedIds,
  onFiltersChange,
  onLoadMore,
  onFavorite,
  onViewDetails,
  onToggleCompareMode,
  onToggleJobCompare,
  onHideJob,
  sortMode,
  onSortModeChange,
  bestForMeNote,
  scoredOnly = false,
  onScoredOnlyChange,
}: JobsCanvasProps) {
  // Internal compare state — used when controlled props are not provided
  const [internalCompareMode, setInternalCompareMode] = useState(false);
  const [internalSelectedIds, setInternalSelectedIds] = useState<Set<number>>(new Set());
  const [compareDialogOpen, setCompareDialogOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"list" | "map" | "split">("list");

  const isCompareMode = controlledCompareMode ?? internalCompareMode;
  const selectedJobIds = controlledSelectedIds ?? internalSelectedIds;

  const handleToggleCompareMode = useCallback(() => {
    if (onToggleCompareMode) {
      onToggleCompareMode();
    } else {
      setInternalCompareMode((prev) => {
        if (prev) setInternalSelectedIds(new Set());
        return !prev;
      });
    }
  }, [onToggleCompareMode]);

  const handleToggleJobCompare = useCallback(
    (jobId: number) => {
      if (onToggleJobCompare) {
        onToggleJobCompare(jobId);
      } else {
        setInternalSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(jobId)) {
            next.delete(jobId);
          } else if (next.size < MAX_COMPARE_JOBS) {
            next.add(jobId);
          }
          return next;
        });
      }
    },
    [onToggleJobCompare]
  );

  const handleOpenCompare = useCallback(() => {
    if (selectedJobIds.size >= 2) {
      setCompareDialogOpen(true);
    }
  }, [selectedJobIds]);

  /** Jobs selected for comparison, in stable order matching the jobs array. */
  const selectedJobs = useMemo(
    () => jobs.filter((job) => selectedJobIds.has(job.id)),
    [jobs, selectedJobIds]
  );

  const observerRef = useRef<IntersectionObserver | null>(null);
  // Guard ref to prevent duplicate onLoadMore calls before React re-renders
  const loadMoreFiredRef = useRef(false);

  // Reset the guard when loading finishes so the next intersection can fire
  useEffect(() => {
    if (!isLoading) loadMoreFiredRef.current = false;
  }, [isLoading]);

  // Disconnect the IntersectionObserver when the component unmounts to prevent
  // leaked callbacks that could fire after the component is gone.
  useEffect(() => {
    return () => {
      if (observerRef.current) {
        observerRef.current.disconnect();
        observerRef.current = null;
      }
    };
  }, []);

  // Infinite scroll sentinel
  const lastJobRef = useCallback(
    (node: HTMLElement | null) => {
      // Always disconnect the previous observer first to prevent leaks
      if (observerRef.current) {
        observerRef.current.disconnect();
        observerRef.current = null;
      }
      if (isLoading || !node) return;

      observerRef.current = new IntersectionObserver((entries) => {
        if (entries[0]?.isIntersecting && hasMore && !loadMoreFiredRef.current) {
          loadMoreFiredRef.current = true;
          onLoadMore();
        }
      });
      observerRef.current.observe(node);
    },
    [isLoading, hasMore, onLoadMore]
  );

  return (
    <div className="flex h-full flex-col" role="region" aria-label="Job listings">
      <FilterBar filters={filters} onFiltersChange={onFiltersChange} />

      {/* Results count + compare toggle */}
      <TopBarActions>
        <JobsCount shown={jobs.length} total={totalCount} isLoading={isLoading} inBar />
        {jobs.length >= 2 && <CompareToggle isCompareMode={isCompareMode} onToggle={handleToggleCompareMode} />}
      </TopBarActions>
      <div className="flex flex-wrap items-center justify-between gap-1 px-3 py-2">
        <div className="hidden md:contents">
          <JobsCount shown={jobs.length} total={totalCount} isLoading={isLoading} inBar={false} />
        </div>

        {onSortModeChange && (
          <Button
            variant={sortMode === "best_for_me" ? "secondary" : "ghost"}
            size="sm"
            className="h-7 gap-1.5 text-xs"
            onClick={() =>
              onSortModeChange(sortMode === "best_for_me" ? "recent" : "best_for_me")
            }
            aria-pressed={sortMode === "best_for_me"}
            title="Rank by your job-fit evaluation scores"
          >
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            Best for me
          </Button>
        )}

        {sortMode === "best_for_me" && onScoredOnlyChange && (
          <Button
            variant={scoredOnly ? "secondary" : "ghost"}
            size="sm"
            className="h-7 gap-1.5 text-xs"
            onClick={() => onScoredOnlyChange(!scoredOnly)}
            aria-pressed={scoredOnly}
            title="Show only the jobs you have evaluated"
          >
            <Target className="h-3 w-3" aria-hidden="true" />
            Scored only
          </Button>
        )}

        {jobs.length >= 2 && (
          <div className="hidden md:contents">
            <CompareToggle isCompareMode={isCompareMode} onToggle={handleToggleCompareMode} />
          </div>
        )}

        {/* List / Map / Split toggle */}
        <div className="flex items-center rounded-md border max-md:ml-auto" role="tablist" aria-label="View mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "list"}
            className={`inline-flex items-center gap-1 rounded-l-md px-2.5 py-1 text-xs font-medium transition-colors ${
              viewMode === "list"
                ? "bg-primary text-primary-foreground"
                : "bg-transparent text-muted-foreground hover:bg-accent"
            }`}
            onClick={() => setViewMode("list")}
          >
            <List className="h-3 w-3" aria-hidden="true" />
            List
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "split"}
            className={`inline-flex items-center gap-1 border-l border-r px-2.5 py-1 text-xs font-medium transition-colors ${
              viewMode === "split"
                ? "bg-primary text-primary-foreground"
                : "bg-transparent text-muted-foreground hover:bg-accent"
            }`}
            onClick={() => setViewMode("split")}
          >
            <LayoutGrid className="h-3 w-3" aria-hidden="true" />
            Split
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "map"}
            className={`inline-flex items-center gap-1 rounded-r-md px-2.5 py-1 text-xs font-medium transition-colors ${
              viewMode === "map"
                ? "bg-primary text-primary-foreground"
                : "bg-transparent text-muted-foreground hover:bg-accent"
            }`}
            onClick={() => setViewMode("map")}
          >
            <Map className="h-3 w-3" aria-hidden="true" />
            Map
          </button>
        </div>
      </div>

      {sortMode === "best_for_me" && <BestForMeNote note={bestForMeNote} />}

      {/* Compare action bar */}
      {isCompareMode && (
        <div className="flex items-center gap-2 border-t border-b bg-muted/30 px-3 py-2">
          <p className="text-xs text-muted-foreground">
            Select 2-3 jobs to compare
          </p>
          {selectedJobIds.size > 0 && (
            <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
              {selectedJobIds.size}/{MAX_COMPARE_JOBS} selected
            </Badge>
          )}
          <Button
            size="sm"
            className="ml-auto h-7 gap-1.5 text-xs"
            disabled={selectedJobIds.size < 2}
            onClick={handleOpenCompare}
          >
            <GitCompareArrows className="h-3 w-3" aria-hidden="true" />
            Compare ({selectedJobIds.size})
          </Button>
        </div>
      )}

      {/* Job cards (list), map view, or split view */}
      {viewMode === "map" ? (
        <div className="flex-1 px-3 pb-3">
          <GoogleMapView filters={filters} onViewDetails={onViewDetails} />
        </div>
      ) : viewMode === "split" ? (
        <div className="flex flex-1 gap-3 overflow-hidden px-3 pb-3">
          {/* Left: scrollable job list */}
          <div className="w-1/2 overflow-y-auto space-y-2" role="feed" aria-busy={isLoading} aria-label="Job results">
              {jobs.map((job, index) => (
                <div
                  key={job.id}
                  ref={index === jobs.length - 1 ? lastJobRef : undefined}
                >
                  <JobCard
                    job={job}
                    isFavorited={favoritedJobIds.has(job.id)}
                    isCompareMode={isCompareMode}
                    isSelected={selectedJobIds.has(job.id)}
                    onFavorite={onFavorite}
                    onViewDetails={onViewDetails}
                    onToggleCompare={handleToggleJobCompare}
                    onHide={onHideJob}
                  />
                </div>
              ))}
              {isLoading && (
                <span role="status" aria-label="Loading more jobs">
                  <span className="flex items-center justify-center py-4">
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                  </span>
                </span>
              )}
            {/* end split job list */}
          </div>
          {/* Right: sticky map */}
          <div className="w-1/2">
            <GoogleMapView filters={filters} onViewDetails={onViewDetails} />
          </div>
        </div>
      ) : (
      <div className="flex-1 overflow-y-auto px-3 pb-3" role="feed" aria-busy={isLoading} aria-label="Job results">
        {jobs.length === 0 && isLoading ? (
          <JobCardSkeletonList count={5} />
        ) : jobs.length === 0 && !isLoading ? (
          sortMode === "best_for_me" && scoredOnly ? (
            <EmptyState
              icon={Target}
              title={hasActiveFilters(filters) ? "No evaluated jobs match" : "No evaluated jobs yet"}
              description={
                hasActiveFilters(filters)
                  ? "None of the jobs you have evaluated match these filters."
                  : "Evaluate a job from its card or ask the chat to, and it shows up here."
              }
            >
              <Button variant="outline" size="sm" onClick={() => onScoredOnlyChange?.(false)}>
                Show all jobs
              </Button>
            </EmptyState>
          ) : hasActiveFilters(filters) ? (
            <EmptyState
              icon={SearchX}
              title="No jobs found matching your criteria"
              description="Try adjusting your filters, broadening your search terms, or removing some filter conditions to see more results."
            >
              <Button
                variant="outline"
                size="sm"
                onClick={() => onFiltersChange({})}
              >
                Clear All Filters
              </Button>
            </EmptyState>
          ) : (
            <EmptyState
              icon={Briefcase}
              title="No jobs yet"
              description='Use the chat to search for jobs. Try saying "Find me remote React developer positions" or use the filters above.'
            />
          )
        ) : (
          <div className="space-y-2" aria-label="Job results">
            {jobs.map((job, index) => (
              <div
                key={job.id}
                ref={index === jobs.length - 1 ? lastJobRef : undefined}
              >
                <JobCard
                  job={job}
                  isFavorited={favoritedJobIds.has(job.id)}
                  isCompareMode={isCompareMode}
                  isSelected={selectedJobIds.has(job.id)}
                  onFavorite={onFavorite}
                  onViewDetails={onViewDetails}
                  onToggleCompare={handleToggleJobCompare}
                  onHide={onHideJob}
                />
              </div>
            ))}

            {isLoading && (
              <div>
                <div className="flex items-center justify-center py-4" role="status" aria-label="Loading more jobs">
                  <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" />
                  <span className="sr-only">Loading more jobs...</span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {/* Compare dialog */}
      <JobCompareDialog
        jobs={selectedJobs}
        open={compareDialogOpen}
        onOpenChange={setCompareDialogOpen}
      />
    </div>
  );
});
