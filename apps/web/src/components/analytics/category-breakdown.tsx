"use client";

import type {
  AnalyticsCategoryBreakdown,
  CommentCategory,
} from "@reviewpilot/shared";

interface CategoryBreakdownProps {
  breakdown: AnalyticsCategoryBreakdown[];
}

const CATEGORY_ORDER: CommentCategory[] = [
  "security",
  "bug",
  "performance",
  "readability",
  "style",
];

const CATEGORY_LABELS: Record<CommentCategory, string> = {
  security: "Security",
  bug: "Bug",
  performance: "Performance",
  readability: "Readability",
  style: "Style",
};

function formatRate(value: number): string {
  const clamped = Math.max(0, Math.min(100, value));
  return Number.isInteger(clamped) ? `${clamped}%` : `${clamped.toFixed(1)}%`;
}

function ThumbsUpIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M5.5 7.25V13.5H3a1 1 0 0 1-1-1V8.25a1 1 0 0 1 1-1h2.5Zm0 0 2.15-4.3a1.25 1.25 0 0 1 2.35.57V6.5h2.65a1.35 1.35 0 0 1 1.33 1.59l-.68 3.9A1.75 1.75 0 0 1 11.58 13.5H5.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ThumbsDownIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M5.5 8.75V2.5H3a1 1 0 0 0-1 1v4.25a1 1 0 0 0 1 1h2.5Zm0 0 2.15 4.3a1.25 1.25 0 0 0 2.35-.57V9.5h2.65a1.35 1.35 0 0 0 1.33-1.59l-.68-3.9A1.75 1.75 0 0 0 11.58 2.5H5.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CategoryBreakdown({ breakdown }: CategoryBreakdownProps) {
  const byCategory = new Map<CommentCategory, AnalyticsCategoryBreakdown>(
    breakdown.map((item) => [item.category, item]),
  );

  const rows: AnalyticsCategoryBreakdown[] = CATEGORY_ORDER.map((category) => {
    const existing = byCategory.get(category);
    if (existing) {
      return existing;
    }
    return {
      category,
      totalComments: 0,
      acceptedComments: 0,
      thumbsUp: 0,
      thumbsDown: 0,
      resolved: 0,
      lineChangedAfter: 0,
      acceptanceRate: 0,
    };
  });

  const totalCommentsAcrossCategories = rows.reduce(
    (sum, item) => sum + item.totalComments,
    0,
  );

  return (
    <section
      aria-labelledby="category-section-heading"
      className="analytics-section"
    >
      <div className="dash-panel">
        <div className="dash-panel-header">
          <div>
            <h2 id="category-section-heading" className="dash-panel-title">
              Comment quality by category
            </h2>
            <p className="trends-subtitle">
              Acceptance rate and developer feedback signals across all five
              review categories.
            </p>
          </div>
          <span className="category-total-meta">
            {totalCommentsAcrossCategories.toLocaleString()}{" "}
            {totalCommentsAcrossCategories === 1 ? "comment" : "comments"} total
          </span>
        </div>

        <ul className="category-list">
          {rows.map((item) => {
            const label = CATEGORY_LABELS[item.category];
            const hasComments = item.totalComments > 0;
            const rateClamped = Math.max(
              0,
              Math.min(100, item.acceptanceRate),
            );

            return (
              <li key={item.category} className="category-row">
                <div className="category-row-header">
                  <div className="category-identity">
                    <span className={`cat-badge cat-${item.category}`}>
                      {label}
                    </span>
                    <span className="category-count">
                      {item.totalComments.toLocaleString()}{" "}
                      {item.totalComments === 1 ? "comment" : "comments"}
                    </span>
                  </div>

                  <div className="category-rate-group">
                    <span className="category-rate-value">
                      {hasComments ? formatRate(rateClamped) : "No comments"}
                    </span>
                    {hasComments && (
                      <span className="category-accepted-sub">
                        {item.acceptedComments.toLocaleString()} accepted
                      </span>
                    )}
                  </div>
                </div>

                <div
                  className="category-progress-track"
                  role="progressbar"
                  aria-label={`${label} acceptance rate`}
                  aria-valuenow={hasComments ? Math.round(rateClamped) : 0}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuetext={
                    hasComments
                      ? `${formatRate(rateClamped)} (${item.acceptedComments} of ${item.totalComments} comments accepted)`
                      : "No comments recorded"
                  }
                >
                  <div
                    className={`category-progress-fill ${
                      hasComments && rateClamped < 50
                        ? "category-progress-fill-warn"
                        : ""
                    }`}
                    style={{ width: `${hasComments ? rateClamped : 0}%` }}
                  />
                </div>

                <dl className="category-signals">
                  <div className="category-signal-item category-signal-up">
                    <dt>
                      <ThumbsUpIcon />
                      <span>Thumbs up</span>
                    </dt>
                    <dd>{item.thumbsUp.toLocaleString()}</dd>
                  </div>

                  <div className="category-signal-item category-signal-down">
                    <dt>
                      <ThumbsDownIcon />
                      <span>Thumbs down</span>
                    </dt>
                    <dd>{item.thumbsDown.toLocaleString()}</dd>
                  </div>

                  <div className="category-signal-item">
                    <dt>Resolved</dt>
                    <dd>{item.resolved.toLocaleString()}</dd>
                  </div>

                  <div className="category-signal-item">
                    <dt>Line changed after</dt>
                    <dd>{item.lineChangedAfter.toLocaleString()}</dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
