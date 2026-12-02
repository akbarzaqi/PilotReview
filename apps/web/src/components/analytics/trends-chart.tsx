"use client";

import type { AnalyticsWeeklyPoint } from "@reviewpilot/shared";

interface TrendsChartProps {
  weeklyTrends: AnalyticsWeeklyPoint[];
}

function formatWeekLabel(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    return isoDate;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

function formatFullWeekDate(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    return isoDate;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

function formatRate(value: number): string {
  const clamped = Math.max(0, Math.min(100, value));
  return Number.isInteger(clamped) ? `${clamped}%` : `${clamped.toFixed(1)}%`;
}

export function TrendsChart({ weeklyTrends }: TrendsChartProps) {
  const totalReviewsInRange = weeklyTrends.reduce(
    (sum, pt) => sum + pt.totalReviews,
    0,
  );
  const maxReviews = weeklyTrends.reduce(
    (max, pt) => Math.max(max, pt.totalReviews),
    1,
  );

  const latestPoint =
    weeklyTrends.length > 0 ? weeklyTrends[weeklyTrends.length - 1] : null;
  const firstPoint = weeklyTrends.length > 0 ? weeklyTrends[0] : null;

  const chartSummary =
    firstPoint && latestPoint
      ? `Weekly acceptance rate and review volume across ${weeklyTrends.length} ${
          weeklyTrends.length === 1 ? "week" : "weeks"
        } from ${formatFullWeekDate(firstPoint.weekStart)} to ${formatFullWeekDate(
          latestPoint.weekStart,
        )}. Total reviews: ${totalReviewsInRange}. Latest week acceptance rate: ${formatRate(
          latestPoint.acceptanceRate,
        )} across ${latestPoint.totalReviews} ${
          latestPoint.totalReviews === 1 ? "review" : "reviews"
        }.`
      : "No weekly trend data available for the selected filters.";

  return (
    <section
      aria-labelledby="trends-section-heading"
      className="analytics-section"
    >
      <div className="dash-panel">
        <div className="dash-panel-header trends-header">
          <div>
            <h2 id="trends-section-heading" className="dash-panel-title">
              Weekly acceptance rate &amp; review volume
            </h2>
            <p className="trends-subtitle">
              Track whether review usefulness stays above the 50% target as PR
              volume changes week over week.
            </p>
          </div>

          <ul className="trends-legend" aria-label="Chart legend">
            <li className="trends-legend-item">
              <span
                className="trends-swatch trends-swatch-rate"
                aria-hidden="true"
              />
              <span>Acceptance rate (%)</span>
            </li>
            <li className="trends-legend-item">
              <span
                className="trends-swatch trends-swatch-volume"
                aria-hidden="true"
              />
              <span>Review volume</span>
            </li>
            <li className="trends-legend-item">
              <span
                className="trends-swatch trends-swatch-target"
                aria-hidden="true"
              />
              <span>50% target</span>
            </li>
          </ul>
        </div>

        {weeklyTrends.length === 0 ? (
          <div className="trends-empty">
            <p className="trends-empty-text">
              No weekly trend points are available in this date range yet.
              Completed pull request reviews will populate weekly buckets here.
            </p>
          </div>
        ) : (
          <div className="trends-body">
            <figure className="trends-figure">
              <figcaption className="sr-only">{chartSummary}</figcaption>

              <div
                className="trends-chart-scroll"
                role="img"
                aria-label={chartSummary}
              >
                <div className="trends-plot-frame">
                  <div className="trends-y-axis" aria-hidden="true">
                    <span>100%</span>
                    <span>50%</span>
                    <span>0%</span>
                  </div>

                  <div className="trends-plot-area">
                    <div
                      className="trends-target-line"
                      aria-hidden="true"
                      title="50% acceptance rate target"
                    >
                      <span className="trends-target-tag">50% target</span>
                    </div>

                    <div className="trends-bars-row">
                      {weeklyTrends.map((point) => {
                        const rateHeight = Math.max(
                          0,
                          Math.min(100, point.acceptanceRate),
                        );
                        const volumeHeight = Math.max(
                          0,
                          Math.min(
                            100,
                            Math.round((point.totalReviews / maxReviews) * 100),
                          ),
                        );
                        const weekLabel = formatWeekLabel(point.weekStart);

                        return (
                          <div key={point.weekStart} className="trends-col">
                            <div className="trends-col-values">
                              <span className="trends-rate-label">
                                {point.totalComments > 0
                                  ? formatRate(point.acceptanceRate)
                                  : "—"}
                              </span>
                              <span className="trends-vol-label">
                                {point.totalReviews} PR
                                {point.totalReviews === 1 ? "" : "s"}
                              </span>
                            </div>

                            <div className="trends-bar-pair">
                              <div className="trends-bar-track">
                                <div
                                  className="trends-bar trends-bar-rate"
                                  style={{
                                    height: `${point.totalComments > 0 ? Math.max(rateHeight, 3) : 0}%`,
                                  }}
                                />
                              </div>
                              <div className="trends-bar-track">
                                <div
                                  className="trends-bar trends-bar-volume"
                                  style={{
                                    height: `${point.totalReviews > 0 ? Math.max(volumeHeight, 6) : 0}%`,
                                  }}
                                />
                              </div>
                            </div>

                            <span className="trends-x-label">{weekLabel}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </figure>

            <div className="trends-table-wrap">
              <table className="review-table analytics-table">
                <caption className="sr-only">
                  Weekly acceptance rate and review volume breakdown
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Week of</th>
                    <th scope="col">Reviews</th>
                    <th scope="col">Comments</th>
                    <th scope="col">Accepted</th>
                    <th scope="col">Acceptance Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {weeklyTrends.map((point) => (
                    <tr key={point.weekStart}>
                      <td data-label="Week of" className="review-mono-cell">
                        {formatFullWeekDate(point.weekStart)}
                      </td>
                      <td data-label="Reviews" className="review-mono-cell">
                        {point.totalReviews.toLocaleString()}
                      </td>
                      <td data-label="Comments" className="review-mono-cell">
                        {point.totalComments.toLocaleString()}
                      </td>
                      <td data-label="Accepted" className="review-mono-cell">
                        {point.acceptedComments.toLocaleString()}
                      </td>
                      <td
                        data-label="Acceptance Rate"
                        className="review-mono-cell"
                      >
                        {point.totalComments > 0
                          ? formatRate(point.acceptanceRate)
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
