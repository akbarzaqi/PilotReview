"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import type {
  RepositoryDto,
  ReviewListResponse,
  ReviewStatus,
} from "@reviewpilot/shared";
import {
  ApiError,
  GITHUB_APP_INSTALL_URL,
  fetchRepositories,
  fetchReviews,
  getGitHubLoginUrl,
} from "@/lib/api-client";
import {
  ReviewFilters,
  type ReviewFilterState,
} from "@/components/reviews/review-filters";
import { ReviewTable } from "@/components/reviews/review-table";

const VALID_STATUSES = new Set<ReviewStatus>([
  "queued",
  "running",
  "completed",
  "failed",
  "skipped",
]);

function toStartOfDayIso(dateStr: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return undefined;
  }
  return `${dateStr}T00:00:00.000Z`;
}

function toEndOfDayIso(dateStr: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return undefined;
  }
  return `${dateStr}T23:59:59.999Z`;
}

function ReviewsLoadingSkeleton() {
  return (
    <div
      className="dash-panel skeleton-stack"
      aria-busy="true"
      aria-live="polite"
    >
      <p className="sr-only">Loading pull request reviews...</p>
      <div className="skeleton-row" />
      <div className="skeleton-row" />
      <div className="skeleton-row" />
      <div className="skeleton-row" />
    </div>
  );
}

function DashboardReviewsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const filters: ReviewFilterState = useMemo(() => {
    const rawStatus = searchParams.get("status") ?? "all";
    const status: ReviewStatus | "all" = VALID_STATUSES.has(
      rawStatus as ReviewStatus,
    )
      ? (rawStatus as ReviewStatus)
      : "all";

    return {
      repoId: searchParams.get("repoId") ?? "",
      status,
      from: searchParams.get("from") ?? "",
      to: searchParams.get("to") ?? "",
    };
  }, [searchParams]);

  const hasActiveFilters =
    filters.repoId !== "" ||
    filters.status !== "all" ||
    filters.from !== "" ||
    filters.to !== "";

  const [repositories, setRepositories] = useState<RepositoryDto[]>([]);
  const [data, setData] = useState<ReviewListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const updateUrlFilters = useCallback(
    (next: ReviewFilterState) => {
      const params = new URLSearchParams();
      if (next.repoId) {
        params.set("repoId", next.repoId);
      }
      if (next.status !== "all") {
        params.set("status", next.status);
      }
      if (next.from) {
        params.set("from", next.from);
      }
      if (next.to) {
        params.set("to", next.to);
      }
      const qs = params.toString();
      router.replace(qs ? `/dashboard?${qs}` : "/dashboard", { scroll: false });
    },
    [router],
  );

  const handleReset = useCallback(() => {
    router.replace("/dashboard", { scroll: false });
  }, [router]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      fetchRepositories().catch((repoErr) => {
        if (repoErr instanceof ApiError && repoErr.isUnauthorized) {
          throw repoErr;
        }
        return [] as RepositoryDto[];
      }),
      fetchReviews({
        repoId: filters.repoId || undefined,
        status: filters.status === "all" ? undefined : filters.status,
        from: toStartOfDayIso(filters.from),
        to: toEndOfDayIso(filters.to),
      }),
    ])
      .then(([repos, reviewsResponse]) => {
        if (!cancelled) {
          setRepositories(repos);
          setData(reviewsResponse);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof ApiError
              ? err
              : new ApiError(500, "Failed to load pull request reviews."),
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [filters.repoId, filters.status, filters.from, filters.to, reloadTick]);

  return (
    <>
      <div className="dash-page-header">
        <div className="dash-page-heading">
          <h1 className="dash-page-title">Pull Request Reviews</h1>
          <p className="dash-page-subtitle">
            Inspect recent automated reviews across your connected GitHub
            repositories, filter by status or date range, and open any run to
            view inline findings.
          </p>
        </div>
        <div className="dash-page-actions">
          <Link href="/dashboard/repositories" className="btn btn-secondary btn-compact">
            Manage repositories
          </Link>
        </div>
      </div>

      {error?.isUnauthorized ? (
        <section className="state-panel" aria-label="Authentication required">
          <h2 className="state-panel-title">Sign in to view your reviews</h2>
          <p className="state-panel-body">
            Connect with your GitHub account to inspect pull request reviews,
            configure per-repository rules, and re-run reviews on demand.
          </p>
          <div className="state-panel-actions">
            <a href={getGitHubLoginUrl("/dashboard")} className="btn btn-primary">
              Sign in with GitHub
            </a>
            <a
              href={GITHUB_APP_INSTALL_URL}
              className="btn btn-secondary"
              target="_blank"
              rel="noopener noreferrer"
            >
              Install GitHub App
            </a>
          </div>
        </section>
      ) : (
        <>
          <ReviewFilters
            repositories={repositories}
            value={filters}
            onChange={updateUrlFilters}
            onReset={handleReset}
            disabled={loading}
          />

          {loading ? (
            <ReviewsLoadingSkeleton />
          ) : error ? (
            <section className="state-panel" role="alert">
              <h2 className="state-panel-title">
                {error.isForbidden
                  ? "Access restricted"
                  : error.isOffline
                    ? "Unable to reach PilotReview API"
                    : "Could not load reviews"}
              </h2>
              <p className="state-panel-body">{error.message}</p>
              <div className="state-panel-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-compact"
                  onClick={() => setReloadTick((n) => n + 1)}
                >
                  Retry
                </button>
              </div>
            </section>
          ) : data && data.items.length > 0 ? (
            <ReviewTable reviews={data.items} total={data.total} />
          ) : hasActiveFilters ? (
            <section className="state-panel">
              <h2 className="state-panel-title">No reviews match these filters</h2>
              <p className="state-panel-body">
                Try widening the date range, choosing another status, or
                clearing your active filters.
              </p>
              <div className="state-panel-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={handleReset}
                >
                  Reset filters
                </button>
              </div>
            </section>
          ) : (
            <section className="state-panel">
              <h2 className="state-panel-title">No pull request reviews yet</h2>
              <p className="state-panel-body">
                Install the PilotReview GitHub App on one or more repositories,
                then open or update a pull request. Reviews appear here
                automatically once the webhook runs.
              </p>
              <div className="state-panel-actions">
                <a
                  href={GITHUB_APP_INSTALL_URL}
                  className="btn btn-primary"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Install GitHub App
                </a>
                <Link href="/dashboard/repositories" className="btn btn-secondary">
                  View connected repositories
                </Link>
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<ReviewsLoadingSkeleton />}>
      <DashboardReviewsContent />
    </Suspense>
  );
}
