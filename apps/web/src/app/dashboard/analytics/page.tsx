"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import type { AnalyticsResponse, RepositoryDto } from "@reviewpilot/shared";
import {
  ApiError,
  GITHUB_APP_INSTALL_URL,
  fetchAnalytics,
  fetchRepositories,
  getGitHubLoginUrl,
} from "@/lib/api-client";
import { KpiCards } from "@/components/analytics/kpi-cards";
import { TrendsChart } from "@/components/analytics/trends-chart";
import { CategoryBreakdown } from "@/components/analytics/category-breakdown";

interface AnalyticsFilterState {
  repoId: string;
  from: string;
  to: string;
}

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

function AnalyticsLoadingSkeleton() {
  return (
    <div
      className="analytics-stack"
      aria-busy="true"
      aria-live="polite"
    >
      <p className="sr-only">Loading review analytics...</p>

      <div className="kpi-grid">
        <div className="dash-panel kpi-card skeleton-kpi-card">
          <div className="skeleton-row skeleton-kpi-sm" />
          <div className="skeleton-row skeleton-kpi-lg" />
          <div className="skeleton-row skeleton-kpi-sm" />
        </div>
        <div className="dash-panel kpi-card skeleton-kpi-card">
          <div className="skeleton-row skeleton-kpi-sm" />
          <div className="skeleton-row skeleton-kpi-lg" />
          <div className="skeleton-row skeleton-kpi-sm" />
        </div>
        <div className="dash-panel kpi-card skeleton-kpi-card">
          <div className="skeleton-row skeleton-kpi-sm" />
          <div className="skeleton-row skeleton-kpi-lg" />
          <div className="skeleton-row skeleton-kpi-sm" />
        </div>
        <div className="dash-panel kpi-card skeleton-kpi-card">
          <div className="skeleton-row skeleton-kpi-sm" />
          <div className="skeleton-row skeleton-kpi-lg" />
          <div className="skeleton-row skeleton-kpi-sm" />
        </div>
      </div>

      <div className="dash-panel skeleton-stack">
        <div className="skeleton-row skeleton-chart-block" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>

      <div className="dash-panel skeleton-stack">
        <div className="skeleton-row" />
        <div className="skeleton-row" />
        <div className="skeleton-row" />
      </div>
    </div>
  );
}

function AnalyticsPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const filters: AnalyticsFilterState = useMemo(
    () => ({
      repoId: searchParams.get("repoId") ?? "",
      from: searchParams.get("from") ?? "",
      to: searchParams.get("to") ?? "",
    }),
    [searchParams],
  );

  const hasActiveFilters =
    filters.repoId !== "" || filters.from !== "" || filters.to !== "";

  const [repositories, setRepositories] = useState<RepositoryDto[]>([]);
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const updateUrlFilters = useCallback(
    (next: AnalyticsFilterState) => {
      const params = new URLSearchParams();
      if (next.repoId) {
        params.set("repoId", next.repoId);
      }
      if (next.from) {
        params.set("from", next.from);
      }
      if (next.to) {
        params.set("to", next.to);
      }
      const qs = params.toString();
      router.replace(
        qs ? `/dashboard/analytics?${qs}` : "/dashboard/analytics",
        { scroll: false },
      );
    },
    [router],
  );

  const handleReset = useCallback(() => {
    router.replace("/dashboard/analytics", { scroll: false });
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
      fetchAnalytics({
        repoId: filters.repoId || undefined,
        from: toStartOfDayIso(filters.from),
        to: toEndOfDayIso(filters.to),
      }),
    ])
      .then(([repos, analyticsResponse]) => {
        if (!cancelled) {
          setRepositories(repos);
          setData(analyticsResponse);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof ApiError
              ? err
              : new ApiError(500, "Failed to load review analytics."),
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [filters.repoId, filters.from, filters.to, reloadTick]);

  const isEmptyData =
    data !== null &&
    data.kpis.totalReviews === 0 &&
    data.kpis.totalComments === 0 &&
    data.weeklyTrends.length === 0;

  return (
    <>
      <div className="dash-page-header">
        <div className="dash-page-heading">
          <h1 className="dash-page-title">Review Analytics</h1>
          <p className="dash-page-subtitle">
            Measure comment acceptance rates, review turnaround time, pipeline
            reliability, and feedback signals across your connected
            repositories.
          </p>
        </div>
        <div className="dash-page-actions">
          <Link href="/dashboard" className="btn btn-secondary btn-compact">
            View reviews
          </Link>
        </div>
      </div>

      {error?.isUnauthorized ? (
        <section className="state-panel" aria-label="Authentication required">
          <h2 className="state-panel-title">Sign in to view analytics</h2>
          <p className="state-panel-body">
            Connect with your GitHub account to track pull request review
            acceptance rates, latency, and per-category comment feedback.
          </p>
          <div className="state-panel-actions">
            <a
              href={getGitHubLoginUrl("/dashboard/analytics")}
              className="btn btn-primary"
            >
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
          <section
            className="dash-panel filters-bar"
            aria-label="Filter analytics"
          >
            <div className="analytics-filters-grid">
              <div className="field-group">
                <label htmlFor="analytics-filter-repo" className="field-label">
                  Repository
                </label>
                <select
                  id="analytics-filter-repo"
                  className="field-control"
                  value={filters.repoId}
                  disabled={loading}
                  onChange={(event) =>
                    updateUrlFilters({ ...filters, repoId: event.target.value })
                  }
                >
                  <option value="">All repositories</option>
                  {repositories.map((repo) => (
                    <option key={repo.id} value={repo.id}>
                      {repo.fullName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field-group">
                <label htmlFor="analytics-filter-from" className="field-label">
                  From date
                </label>
                <input
                  id="analytics-filter-from"
                  type="date"
                  className="field-control"
                  value={filters.from}
                  max={filters.to || undefined}
                  disabled={loading}
                  onChange={(event) =>
                    updateUrlFilters({ ...filters, from: event.target.value })
                  }
                />
              </div>

              <div className="field-group">
                <label htmlFor="analytics-filter-to" className="field-label">
                  To date
                </label>
                <input
                  id="analytics-filter-to"
                  type="date"
                  className="field-control"
                  value={filters.to}
                  min={filters.from || undefined}
                  disabled={loading}
                  onChange={(event) =>
                    updateUrlFilters({ ...filters, to: event.target.value })
                  }
                />
              </div>

              <div className="field-group">
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={handleReset}
                  disabled={loading || !hasActiveFilters}
                >
                  Reset
                </button>
              </div>
            </div>
          </section>

          {loading ? (
            <AnalyticsLoadingSkeleton />
          ) : error ? (
            <section className="state-panel" role="alert">
              <h2 className="state-panel-title">
                {error.isForbidden
                  ? "Access restricted"
                  : error.isOffline
                    ? "Unable to reach PilotReview API"
                    : "Could not load analytics"}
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
          ) : isEmptyData ? (
            hasActiveFilters ? (
              <section className="state-panel">
                <h2 className="state-panel-title">
                  No analytics match these filters
                </h2>
                <p className="state-panel-body">
                  Try widening the date range, choosing another repository, or
                  clearing your active filters to view overall metrics.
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
                <h2 className="state-panel-title">No review analytics yet</h2>
                <p className="state-panel-body">
                  Install the PilotReview GitHub App and open a pull request to
                  generate your first automated review. Acceptance rates, timing
                  metrics, and category breakdowns appear here once reviews run.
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
                  <Link href="/dashboard" className="btn btn-secondary">
                    Go to pull request reviews
                  </Link>
                </div>
              </section>
            )
          ) : data ? (
            <div className="analytics-stack">
              <KpiCards kpis={data.kpis} />
              <TrendsChart weeklyTrends={data.weeklyTrends} />
              <CategoryBreakdown breakdown={data.categoryBreakdown} />
            </div>
          ) : null}
        </>
      )}
    </>
  );
}

export default function AnalyticsPage() {
  return (
    <Suspense fallback={<AnalyticsLoadingSkeleton />}>
      <AnalyticsPageContent />
    </Suspense>
  );
}
