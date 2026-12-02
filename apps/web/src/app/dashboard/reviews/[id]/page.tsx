"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { ReviewDetailDto, ReviewStatus } from "@reviewpilot/shared";
import {
  ApiError,
  fetchReviewDetail,
  getGitHubLoginUrl,
} from "@/lib/api-client";
import { CommentList } from "@/components/reviews/comment-list";
import { RerunButton } from "@/components/reviews/rerun-button";

const STATUS_LABELS: Record<ReviewStatus, string> = {
  queued: "Queued",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  skipped: "Skipped",
};

function formatDateTime(iso: string | null): string {
  if (!iso) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatDuration(
  startedAt: string | null,
  finishedAt: string | null,
  status: ReviewStatus,
): string {
  if (!startedAt) {
    return status === "queued" ? "Queued" : "—";
  }
  if (!finishedAt) {
    return status === "running" ? "In progress" : "—";
  }
  const startMs = new Date(startedAt).getTime();
  const endMs = new Date(finishedAt).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    return "—";
  }
  const seconds = Math.round((endMs - startMs) / 1000);
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;
  return remaining > 0 ? `${minutes}m ${remaining}s` : `${minutes}m`;
}

export default function ReviewDetailPage() {
  const params = useParams<{ id: string }>();
  const reviewId = typeof params?.id === "string" ? params.id : "";

  const [review, setReview] = useState<ReviewDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);

  const loadReview = useCallback(async () => {
    if (!reviewId) {
      setError(new ApiError(404, "Review ID is missing."));
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const detail = await fetchReviewDetail(reviewId);
      setReview(detail);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err
          : new ApiError(500, "Failed to load review details."),
      );
    } finally {
      setLoading(false);
    }
  }, [reviewId]);

  useEffect(() => {
    void loadReview();
  }, [loadReview]);

  return (
    <>
      <Link href="/dashboard" className="dash-breadcrumb">
        &larr; Back to reviews
      </Link>

      {loading ? (
        <div
          className="dash-panel skeleton-stack"
          aria-busy="true"
          aria-live="polite"
        >
          <p className="sr-only">Loading review details...</p>
          <div className="skeleton-row" />
          <div className="skeleton-row" />
          <div className="skeleton-row" />
        </div>
      ) : error?.isUnauthorized ? (
        <section className="state-panel" aria-label="Authentication required">
          <h1 className="state-panel-title">Sign in to inspect this review</h1>
          <p className="state-panel-body">
            Your GitHub session is required to view repository review details
            and trigger manual re-reviews.
          </p>
          <div className="state-panel-actions">
            <a
              href={getGitHubLoginUrl(`/dashboard/reviews/${reviewId}`)}
              className="btn btn-primary"
            >
              Sign in with GitHub
            </a>
          </div>
        </section>
      ) : error ? (
        <section className="state-panel" role="alert">
          <h1 className="state-panel-title">
            {error.isNotFound
              ? "Review not found"
              : error.isForbidden
                ? "Access denied"
                : error.isOffline
                  ? "Unable to reach PilotReview API"
                  : "Could not load review"}
          </h1>
          <p className="state-panel-body">{error.message}</p>
          <div className="state-panel-actions">
            <button
              type="button"
              className="btn btn-primary btn-compact"
              onClick={() => void loadReview()}
            >
              Retry
            </button>
            <Link href="/dashboard" className="btn btn-secondary btn-compact">
              Return to reviews
            </Link>
          </div>
        </section>
      ) : review ? (
        <div className="detail-stack">
          <header className="dash-page-header">
            <div className="dash-page-heading">
              <div className="repo-title-row" style={{ marginBottom: "0.375rem" }}>
                <span className="review-repo-name">{review.repoFullName}</span>
                <span className={`status-badge status-${review.status}`}>
                  {STATUS_LABELS[review.status]}
                </span>
              </div>
              <h1 className="dash-page-title">
                {review.prTitle}{" "}
                <span className="pr-number">#{review.prNumber}</span>
              </h1>
            </div>

            <div className="dash-page-actions">
              <a
                href={review.prUrl}
                className="btn btn-secondary btn-compact"
                target="_blank"
                rel="noopener noreferrer"
              >
                Open PR on GitHub
              </a>
              <RerunButton
                reviewId={review.id}
                disabled={review.status === "running"}
                onRerunAccepted={() => void loadReview()}
              />
            </div>
          </header>

          <dl className="meta-strip" aria-label="Review run metadata">
            <div className="meta-item">
              <dt>Commit SHA</dt>
              <dd title={review.commitSha}>{review.commitSha.slice(0, 10)}</dd>
            </div>
            <div className="meta-item">
              <dt>Duration</dt>
              <dd>
                {formatDuration(
                  review.startedAt,
                  review.finishedAt,
                  review.status,
                )}
              </dd>
            </div>
            <div className="meta-item">
              <dt>Tokens used</dt>
              <dd>{review.tokensUsed.toLocaleString("en-US")}</dd>
            </div>
            <div className="meta-item">
              <dt>Inline comments</dt>
              <dd>{review.commentCount}</dd>
            </div>
            <div className="meta-item">
              <dt>Created</dt>
              <dd>
                <time dateTime={review.createdAt}>
                  {formatDateTime(review.createdAt)}
                </time>
              </dd>
            </div>
          </dl>

          {review.errorMessage ? (
            <div className="notice-banner notice-banner-error" role="alert">
              <strong>Review error:</strong> {review.errorMessage}
            </div>
          ) : null}

          <section className="dash-panel" aria-labelledby="review-summary-heading">
            <div className="dash-panel-header">
              <h2 id="review-summary-heading" className="dash-panel-title">
                Review Summary
              </h2>
              {review.truncated ? (
                <span className="cat-badge cat-bug">
                  Truncated diff (budget limit applied)
                </span>
              ) : null}
            </div>

            {review.truncated ? (
              <div
                className="notice-banner"
                style={{
                  borderRadius: 0,
                  borderLeft: "none",
                  borderRight: "none",
                  borderTop: "none",
                }}
              >
                This pull request exceeded the file or diff size budget, so
                PilotReview prioritized the highest-risk files and skipped lower
                priority changes.
              </div>
            ) : null}

            <div className="summary-prose">
              {review.summary ? (
                review.summary
              ) : (
                <p className="field-hint">
                  No summary was recorded for this review run yet.
                </p>
              )}
            </div>
          </section>

          <CommentList comments={review.comments} prUrl={review.prUrl} />
        </div>
      ) : null}
    </>
  );
}
