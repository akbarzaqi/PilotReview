import type { Database } from "@reviewpilot/db";
import type {
  AnalyticsCategoryBreakdown,
  AnalyticsQuery,
  AnalyticsResponse,
  AnalyticsWeeklyPoint,
  CommentCategory,
  ReactionType,
  ReviewStatus,
} from "@reviewpilot/shared";

export const ALL_COMMENT_CATEGORIES: readonly CommentCategory[] = [
  "security",
  "bug",
  "performance",
  "readability",
  "style",
] as const;

export interface AnalyticsRawReview {
  id: string;
  status: ReviewStatus;
  startedAt: Date | string | null;
  finishedAt: Date | string | null;
  createdAt: Date | string;
}

export interface AnalyticsRawComment {
  id: string;
  reviewId: string;
  category: CommentCategory;
  createdAt: Date | string;
  reaction: ReactionType;
  resolved: boolean;
  lineChangedAfter: boolean;
}

export interface AnalyticsRawData {
  reviews: AnalyticsRawReview[];
  comments: AnalyticsRawComment[];
}

export interface AnalyticsStore {
  getAnalyticsRawData(
    userId: string,
    query: AnalyticsQuery,
  ): Promise<AnalyticsRawData>;
}

interface PgQueryResult<Row> {
  rows: Row[];
  rowCount: number | null;
}

interface PgClientLike {
  query<Row = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<PgQueryResult<Row>>;
}

interface ReviewAnalyticsSqlRow {
  id: string;
  status: ReviewStatus;
  started_at: Date | string | null;
  finished_at: Date | string | null;
  created_at: Date | string;
}

interface CommentAnalyticsSqlRow {
  id: string;
  review_id: string;
  category: CommentCategory;
  created_at: Date | string;
  reaction: ReactionType | null;
  resolved: boolean | null;
  line_changed_after: boolean | null;
}

/**
 * Parameterized, tenant-scoped Drizzle/PostgreSQL implementation of `AnalyticsStore`.
 * Every query enforces `repo.owner_user_id = $1` and uses indexed filters on
 * `repositories(owner_user_id)`, `reviews(repo_id, created_at)`, and `comments(review_id)`.
 */
export function createDrizzleAnalyticsStore(db: Database): AnalyticsStore {
  const client = db.$client as unknown as PgClientLike;

  return {
    async getAnalyticsRawData(
      userId: string,
      query: AnalyticsQuery,
    ): Promise<AnalyticsRawData> {
      const conditions: string[] = ["repo.owner_user_id = $1"];
      const params: unknown[] = [userId];

      if (query.repoId) {
        params.push(query.repoId);
        conditions.push(`r.repo_id = $${params.length}`);
      }
      if (query.from) {
        params.push(query.from);
        conditions.push(`r.created_at >= $${params.length}`);
      }
      if (query.to) {
        params.push(query.to);
        conditions.push(`r.created_at <= $${params.length}`);
      }

      const whereClause = conditions.join(" AND ");

      const [reviewsResult, commentsResult] = await Promise.all([
        client.query<ReviewAnalyticsSqlRow>(
          `SELECT
             r.id,
             r.status,
             r.started_at,
             r.finished_at,
             r.created_at
           FROM reviews r
           INNER JOIN repositories repo ON repo.id = r.repo_id
           WHERE ${whereClause}
           ORDER BY r.created_at ASC, r.id ASC`,
          params,
        ),
        client.query<CommentAnalyticsSqlRow>(
          `SELECT
             c.id,
             c.review_id,
             c.category,
             c.created_at,
             f.reaction,
             f.resolved,
             f.line_changed_after
           FROM comments c
           INNER JOIN reviews r ON r.id = c.review_id
           INNER JOIN repositories repo ON repo.id = r.repo_id
           LEFT JOIN feedback f ON f.comment_id = c.id
           WHERE ${whereClause}
           ORDER BY c.created_at ASC, c.id ASC`,
          params,
        ),
      ]);

      return {
        reviews: reviewsResult.rows.map((row) => ({
          id: row.id,
          status: row.status,
          startedAt: row.started_at,
          finishedAt: row.finished_at,
          createdAt: row.created_at,
        })),
        comments: commentsResult.rows.map((row) => ({
          id: row.id,
          reviewId: row.review_id,
          category: row.category,
          createdAt: row.created_at,
          reaction: row.reaction ?? "none",
          resolved: Boolean(row.resolved),
          lineChangedAfter: Boolean(row.line_changed_after),
        })),
      };
    },
  };
}

function round1(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.round(value * 10) / 10;
}

function safeRatePercent(numerator: number, denominator: number): number {
  if (denominator <= 0) {
    return 0;
  }
  return round1((numerator / denominator) * 100);
}

function toTimestampMs(value: Date | string | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Returns the Monday 00:00:00 UTC ISO date (`YYYY-MM-DD`) for the week containing `value`.
 */
export function getMondayUtcIsoDate(value: Date | string): string {
  const ms = toTimestampMs(value);
  if (ms === null) {
    return "1970-01-05";
  }
  const date = new Date(ms);
  const dayOfWeek = date.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  const mondayUtcMs = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate() - daysSinceMonday,
  );
  return new Date(mondayUtcMs).toISOString().slice(0, 10);
}

/**
 * A comment is considered accepted if it received a thumbs-up reaction,
 * its review thread was resolved, or the commented line was modified in a later commit.
 */
export function isCommentAccepted(
  comment: Pick<AnalyticsRawComment, "reaction" | "resolved" | "lineChangedAfter">,
): boolean {
  return (
    comment.reaction === "thumbs_up" ||
    comment.resolved === true ||
    comment.lineChangedAfter === true
  );
}

interface WeeklyAccumulator {
  totalReviews: number;
  totalComments: number;
  acceptedComments: number;
}

interface CategoryAccumulator {
  totalComments: number;
  acceptedComments: number;
  thumbsUp: number;
  thumbsDown: number;
  resolved: number;
  lineChangedAfter: number;
}

/**
 * Pure, zero-safe analytics aggregation over raw reviews and comments.
 */
export function computeAnalytics(input: AnalyticsRawData): AnalyticsResponse {
  const totalReviews = input.reviews.length;
  const totalComments = input.comments.length;

  let completedCount = 0;
  let failedCount = 0;
  let durationSumSec = 0;
  let durationCount = 0;

  const reviewWeekById = new Map<string, string>();
  const weeklyMap = new Map<string, WeeklyAccumulator>();

  const getOrCreateWeek = (weekStart: string): WeeklyAccumulator => {
    let bucket = weeklyMap.get(weekStart);
    if (!bucket) {
      bucket = { totalReviews: 0, totalComments: 0, acceptedComments: 0 };
      weeklyMap.set(weekStart, bucket);
    }
    return bucket;
  };

  for (const review of input.reviews) {
    const weekStart = getMondayUtcIsoDate(review.createdAt);
    reviewWeekById.set(review.id, weekStart);
    getOrCreateWeek(weekStart).totalReviews += 1;

    if (review.status === "completed") {
      completedCount += 1;
      const startMs = toTimestampMs(review.startedAt);
      const finishMs = toTimestampMs(review.finishedAt);
      if (startMs !== null && finishMs !== null && finishMs >= startMs) {
        durationSumSec += (finishMs - startMs) / 1000;
        durationCount += 1;
      }
    } else if (review.status === "failed") {
      failedCount += 1;
    }
  }

  const categoryMap = new Map<CommentCategory, CategoryAccumulator>();
  for (const category of ALL_COMMENT_CATEGORIES) {
    categoryMap.set(category, {
      totalComments: 0,
      acceptedComments: 0,
      thumbsUp: 0,
      thumbsDown: 0,
      resolved: 0,
      lineChangedAfter: 0,
    });
  }

  let totalAcceptedComments = 0;

  for (const comment of input.comments) {
    const accepted = isCommentAccepted(comment);
    if (accepted) {
      totalAcceptedComments += 1;
    }

    const weekStart =
      reviewWeekById.get(comment.reviewId) ??
      getMondayUtcIsoDate(comment.createdAt);
    const weekBucket = getOrCreateWeek(weekStart);
    weekBucket.totalComments += 1;
    if (accepted) {
      weekBucket.acceptedComments += 1;
    }

    const catBucket = categoryMap.get(comment.category);
    if (catBucket) {
      catBucket.totalComments += 1;
      if (accepted) {
        catBucket.acceptedComments += 1;
      }
      if (comment.reaction === "thumbs_up") {
        catBucket.thumbsUp += 1;
      } else if (comment.reaction === "thumbs_down") {
        catBucket.thumbsDown += 1;
      }
      if (comment.resolved) {
        catBucket.resolved += 1;
      }
      if (comment.lineChangedAfter) {
        catBucket.lineChangedAfter += 1;
      }
    }
  }

  const weeklyTrends: AnalyticsWeeklyPoint[] = Array.from(weeklyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([weekStart, bucket]) => ({
      weekStart,
      totalReviews: bucket.totalReviews,
      totalComments: bucket.totalComments,
      acceptedComments: bucket.acceptedComments,
      acceptanceRate: safeRatePercent(
        bucket.acceptedComments,
        bucket.totalComments,
      ),
    }));

  const categoryBreakdown: AnalyticsCategoryBreakdown[] =
    ALL_COMMENT_CATEGORIES.map((category) => {
      const bucket = categoryMap.get(category)!;
      return {
        category,
        totalComments: bucket.totalComments,
        acceptedComments: bucket.acceptedComments,
        thumbsUp: bucket.thumbsUp,
        thumbsDown: bucket.thumbsDown,
        resolved: bucket.resolved,
        lineChangedAfter: bucket.lineChangedAfter,
        acceptanceRate: safeRatePercent(
          bucket.acceptedComments,
          bucket.totalComments,
        ),
      };
    });

  return {
    kpis: {
      totalReviews,
      totalComments,
      acceptanceRate: safeRatePercent(totalAcceptedComments, totalComments),
      avgCommentsPerPr:
        totalReviews > 0 ? round1(totalComments / totalReviews) : 0,
      avgReviewDurationSec:
        durationCount > 0 ? round1(durationSumSec / durationCount) : 0,
      successRate: safeRatePercent(completedCount, completedCount + failedCount),
    },
    weeklyTrends,
    categoryBreakdown,
  };
}
