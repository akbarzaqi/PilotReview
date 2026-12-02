"use client";

import Link from "next/link";
import type { ReviewStatus, ReviewSummaryDto } from "@reviewpilot/shared";

interface ReviewTableProps {
  reviews: ReviewSummaryDto[];
  total: number;
}

const STATUS_LABELS: Record<ReviewStatus, string> = {
  queued: "Queued",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  skipped: "Skipped",
};

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatDuration(startedAt: string | null, finishedAt: string | null): string | null {
  if (!startedAt || !finishedAt) {
    return null;
  }
  const startMs = new Date(startedAt).getTime();
  const endMs = new Date(finishedAt).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    return null;
  }
  const seconds = Math.round((endMs - startMs) / 1000);
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;
  return remaining > 0 ? `${minutes}m ${remaining}s` : `${minutes}m`;
}

export function ReviewTable({ reviews, total }: ReviewTableProps) {
  return (
    <div className="dash-panel">
      <div className="table-meta-bar">
        <span>
          Showing <strong>{reviews.length}</strong> of <strong>{total}</strong>{" "}
          {total === 1 ? "review" : "reviews"}
        </span>
      </div>

      <table className="review-table">
        <thead>
          <tr>
            <th scope="col">Pull Request</th>
            <th scope="col">Repository</th>
            <th scope="col">Status</th>
            <th scope="col">Time &amp; Duration</th>
            <th scope="col">Comments</th>
            <th scope="col">
              <span className="sr-only">Action</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {reviews.map((review) => {
            const duration = formatDuration(review.startedAt, review.finishedAt);
            const detailHref = `/dashboard/reviews/${encodeURIComponent(review.id)}`;

            return (
              <tr key={review.id}>
                <td data-label="Pull Request">
                  <Link href={detailHref} className="review-pr-link">
                    <span className="review-pr-title-text">{review.prTitle}</span>
                    <span className="review-pr-num">
                      #{review.prNumber} · {review.commitSha.slice(0, 7)}
                    </span>
                  </Link>
                </td>
                <td data-label="Repository">
                  <span className="review-repo-name">{review.repoFullName}</span>
                </td>
                <td data-label="Status">
                  <span className={`status-badge status-${review.status}`}>
                    {STATUS_LABELS[review.status]}
                  </span>
                </td>
                <td data-label="Time & Duration" className="review-mono-cell">
                  <time dateTime={review.createdAt}>
                    {formatDateTime(review.createdAt)}
                  </time>
                  {duration ? (
                    <span className="review-sub-meta">Duration {duration}</span>
                  ) : null}
                </td>
                <td data-label="Comments" className="review-mono-cell">
                  {review.commentCount}
                  {review.truncated ? (
                    <span className="review-sub-meta">Truncated</span>
                  ) : null}
                </td>
                <td data-label="Action">
                  <Link href={detailHref} className="review-detail-link">
                    Inspect
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
