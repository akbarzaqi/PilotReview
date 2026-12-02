"use client";

import type { AnalyticsResponse } from "@reviewpilot/shared";

interface KpiCardsProps {
  kpis: AnalyticsResponse["kpis"];
}

type TargetStatus = "on-target" | "needs-attention" | "no-data";

interface KpiCardModel {
  id: string;
  label: string;
  value: string;
  targetLabel: string;
  detail: string;
  status: TargetStatus;
}

function formatPercent(value: number): string {
  const clamped = Math.max(0, Math.min(100, value));
  return Number.isInteger(clamped) ? `${clamped}%` : `${clamped.toFixed(1)}%`;
}

function formatDuration(seconds: number): string {
  const rounded = Math.max(0, Math.round(seconds));
  if (rounded < 60) {
    return `${rounded}s`;
  }
  const minutes = Math.floor(rounded / 60);
  const remSeconds = rounded % 60;
  if (minutes < 60) {
    return remSeconds === 0 ? `${minutes}m` : `${minutes}m ${remSeconds}s`;
  }
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes === 0 ? `${hours}h` : `${hours}h ${remMinutes}m`;
}

function formatDecimal(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function StatusIcon({ status }: { status: TargetStatus }) {
  if (status === "on-target") {
    return (
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M2.25 6.25 4.75 8.75 9.75 3.5"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (status === "needs-attention") {
    return (
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M6 2.25v4.25m0 2.5h.01"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M3 6h6"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function getStatusLabel(status: TargetStatus): string {
  switch (status) {
    case "on-target":
      return "On target";
    case "needs-attention":
      return "Needs attention";
    case "no-data":
      return "No data";
  }
}

export function KpiCards({ kpis }: KpiCardsProps) {
  const hasReviews = kpis.totalReviews > 0;
  const hasComments = kpis.totalComments > 0;

  const cards: KpiCardModel[] = [
    {
      id: "acceptance-rate",
      label: "Acceptance Rate",
      value: hasComments ? formatPercent(kpis.acceptanceRate) : "—",
      targetLabel: "Target >= 50%",
      detail: hasComments
        ? `${kpis.totalComments.toLocaleString()} ${kpis.totalComments === 1 ? "comment" : "comments"} evaluated`
        : "No inline comments yet",
      status: !hasComments
        ? "no-data"
        : kpis.acceptanceRate >= 50
          ? "on-target"
          : "needs-attention",
    },
    {
      id: "avg-comments",
      label: "Avg Comments / PR",
      value: hasReviews ? formatDecimal(kpis.avgCommentsPerPr) : "—",
      targetLabel: "Target <= 8",
      detail: hasReviews
        ? `Across ${kpis.totalReviews.toLocaleString()} ${kpis.totalReviews === 1 ? "review" : "reviews"}`
        : "No pull requests reviewed",
      status: !hasReviews
        ? "no-data"
        : kpis.avgCommentsPerPr <= 8
          ? "on-target"
          : "needs-attention",
    },
    {
      id: "avg-review-time",
      label: "Avg Review Time",
      value: hasReviews ? formatDuration(kpis.avgReviewDurationSec) : "—",
      targetLabel: "Target < 120s",
      detail: hasReviews
        ? "From webhook receipt to posted review"
        : "No completed runs timed",
      status: !hasReviews
        ? "no-data"
        : kpis.avgReviewDurationSec < 120
          ? "on-target"
          : "needs-attention",
    },
    {
      id: "success-rate",
      label: "Success Rate",
      value: hasReviews ? formatPercent(kpis.successRate) : "—",
      targetLabel: "Target >= 95%",
      detail: hasReviews
        ? "Completed without pipeline failure"
        : "No runs recorded",
      status: !hasReviews
        ? "no-data"
        : kpis.successRate >= 95
          ? "on-target"
          : "needs-attention",
    },
  ];

  return (
    <section aria-labelledby="kpi-section-heading" className="analytics-section">
      <div className="analytics-section-head">
        <h2 id="kpi-section-heading" className="analytics-section-title">
          Key performance indicators
        </h2>
        <p className="analytics-section-subtitle">
          Actual review quality and delivery speed measured against initial
          service targets.
        </p>
      </div>

      <div className="kpi-grid">
        {cards.map((card) => (
          <article key={card.id} className="dash-panel kpi-card">
            <div className="kpi-card-top">
              <h3 className="kpi-label">{card.label}</h3>
              <span className={`kpi-badge kpi-badge-${card.status}`}>
                <StatusIcon status={card.status} />
                <span>{getStatusLabel(card.status)}</span>
              </span>
            </div>

            <p className="kpi-value">{card.value}</p>

            <div className="kpi-footer">
              <span className="kpi-target">{card.targetLabel}</span>
              <span className="kpi-detail">{card.detail}</span>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
