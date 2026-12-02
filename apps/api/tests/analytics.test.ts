import { analyticsResponseSchema } from "@reviewpilot/shared";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { createSessionToken } from "../src/middleware/auth.js";
import { registerAnalyticsRoutes } from "../src/routes/analytics.js";
import {
  ALL_COMMENT_CATEGORIES,
  computeAnalytics,
  getMondayUtcIsoDate,
  type AnalyticsRawData,
  type AnalyticsStore,
} from "../src/services/analytics-service.js";

const SESSION_SECRET = "super-secret-session-signing-key-32bytes";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const REPO_ID = "33333333-3333-4333-8333-333333333333";

function makeAuthHeader(userId = USER_ID) {
  const token = createSessionToken(
    { userId, githubUserId: 1001, login: "alice" },
    SESSION_SECRET,
  );
  return { authorization: `Bearer ${token}` };
}

describe("computeAnalytics", () => {
  it("returns zero-safe KPIs (no NaN or Infinity) and all 5 categories when empty", () => {
    const result = computeAnalytics({ reviews: [], comments: [] });

    expect(analyticsResponseSchema.safeParse(result).success).toBe(true);
    expect(result.kpis).toEqual({
      totalReviews: 0,
      totalComments: 0,
      acceptanceRate: 0,
      avgCommentsPerPr: 0,
      avgReviewDurationSec: 0,
      successRate: 0,
    });
    expect(result.weeklyTrends).toEqual([]);
    expect(result.categoryBreakdown).toHaveLength(ALL_COMMENT_CATEGORIES.length);
    for (const entry of result.categoryBreakdown) {
      expect(entry.totalComments).toBe(0);
      expect(entry.acceptedComments).toBe(0);
      expect(entry.acceptanceRate).toBe(0);
      expect(Number.isNaN(entry.acceptanceRate)).toBe(false);
    }
  });

  it("computes acceptance rate, duration, success rate, weekly trends, and category breakdown", () => {
    const raw: AnalyticsRawData = {
      reviews: [
        // Week 2026-11-23 (Wednesday 2026-11-25)
        {
          id: "rev-1",
          status: "completed",
          startedAt: "2026-11-25T10:00:00.000Z",
          finishedAt: "2026-11-25T10:00:20.000Z", // 20s
          createdAt: "2026-11-25T09:59:55.000Z",
        },
        // Week 2026-11-23 (Sunday 2026-11-29 -> still belongs to Monday 2026-11-23)
        {
          id: "rev-2",
          status: "failed",
          startedAt: "2026-11-29T12:00:00.000Z",
          finishedAt: "2026-11-29T12:00:50.000Z", // failed -> excluded from duration
          createdAt: "2026-11-29T12:00:00.000Z",
        },
        // Week 2026-11-30 (Monday 2026-11-30)
        {
          id: "rev-3",
          status: "completed",
          startedAt: "2026-11-30T08:00:00.000Z",
          finishedAt: "2026-11-30T08:00:40.000Z", // 40s
          createdAt: "2026-11-30T08:00:00.000Z",
        },
        // Week 2026-11-30 (skipped -> excluded from successRate denominator & duration)
        {
          id: "rev-4",
          status: "skipped",
          startedAt: null,
          finishedAt: null,
          createdAt: "2026-12-01T08:00:00.000Z",
        },
      ],
      comments: [
        // Accepted via thumbs_up + resolved (should count once as accepted)
        {
          id: "c-1",
          reviewId: "rev-1",
          category: "security",
          createdAt: "2026-11-25T10:00:10.000Z",
          reaction: "thumbs_up",
          resolved: true,
          lineChangedAfter: false,
        },
        // Not accepted (thumbs_down)
        {
          id: "c-2",
          reviewId: "rev-1",
          category: "security",
          createdAt: "2026-11-25T10:00:12.000Z",
          reaction: "thumbs_down",
          resolved: false,
          lineChangedAfter: false,
        },
        // Accepted via lineChangedAfter only
        {
          id: "c-3",
          reviewId: "rev-3",
          category: "bug",
          createdAt: "2026-11-30T08:00:20.000Z",
          reaction: "none",
          resolved: false,
          lineChangedAfter: true,
        },
        // Accepted via resolved only
        {
          id: "c-4",
          reviewId: "rev-3",
          category: "performance",
          createdAt: "2026-11-30T08:00:25.000Z",
          reaction: "none",
          resolved: true,
          lineChangedAfter: false,
        },
        // Not accepted (none)
        {
          id: "c-5",
          reviewId: "rev-3",
          category: "readability",
          createdAt: "2026-11-30T08:00:30.000Z",
          reaction: "none",
          resolved: false,
          lineChangedAfter: false,
        },
      ],
    };

    const result = computeAnalytics(raw);
    expect(analyticsResponseSchema.safeParse(result).success).toBe(true);

    // 4 reviews, 5 comments, 3 accepted -> 60%, avgCommentsPerPr = 5/4 = 1.3
    // duration = (20 + 40) / 2 = 30s
    // successRate = 2 / (2 + 1) * 100 = 66.7%
    expect(result.kpis).toEqual({
      totalReviews: 4,
      totalComments: 5,
      acceptanceRate: 60,
      avgCommentsPerPr: 1.3,
      avgReviewDurationSec: 30,
      successRate: 66.7,
    });

    // Weekly trends sorted ascending by Monday UTC ISO date
    expect(result.weeklyTrends).toEqual([
      {
        weekStart: "2026-11-23",
        totalReviews: 2,
        totalComments: 2,
        acceptedComments: 1,
        acceptanceRate: 50,
      },
      {
        weekStart: "2026-11-30",
        totalReviews: 2,
        totalComments: 3,
        acceptedComments: 2,
        acceptanceRate: 66.7,
      },
    ]);

    // Category breakdown covers all 5 categories in canonical order
    expect(result.categoryBreakdown).toEqual([
      {
        category: "security",
        totalComments: 2,
        acceptedComments: 1,
        thumbsUp: 1,
        thumbsDown: 1,
        resolved: 1,
        lineChangedAfter: 0,
        acceptanceRate: 50,
      },
      {
        category: "bug",
        totalComments: 1,
        acceptedComments: 1,
        thumbsUp: 0,
        thumbsDown: 0,
        resolved: 0,
        lineChangedAfter: 1,
        acceptanceRate: 100,
      },
      {
        category: "performance",
        totalComments: 1,
        acceptedComments: 1,
        thumbsUp: 0,
        thumbsDown: 0,
        resolved: 1,
        lineChangedAfter: 0,
        acceptanceRate: 100,
      },
      {
        category: "readability",
        totalComments: 1,
        acceptedComments: 0,
        thumbsUp: 0,
        thumbsDown: 0,
        resolved: 0,
        lineChangedAfter: 0,
        acceptanceRate: 0,
      },
      {
        category: "style",
        totalComments: 0,
        acceptedComments: 0,
        thumbsUp: 0,
        thumbsDown: 0,
        resolved: 0,
        lineChangedAfter: 0,
        acceptanceRate: 0,
      },
    ]);
  });

  it("maps Sunday UTC dates to the preceding Monday UTC ISO date", () => {
    expect(getMondayUtcIsoDate("2026-11-29T23:59:59.000Z")).toBe("2026-11-23");
    expect(getMondayUtcIsoDate("2026-11-30T00:00:00.000Z")).toBe("2026-11-30");
  });
});

describe("GET /api/analytics", () => {
  async function createAnalyticsTestApp(rawData: AnalyticsRawData = { reviews: [], comments: [] }) {
    const app = Fastify({ logger: false });
    const getAnalyticsRawData = vi
      .fn<AnalyticsStore["getAnalyticsRawData"]>()
      .mockResolvedValue(rawData);

    await registerAnalyticsRoutes(app, {
      sessionSecret: SESSION_SECRET,
      store: { getAnalyticsRawData },
    });

    return { app, getAnalyticsRawData };
  }

  it("returns 401 when unauthenticated", async () => {
    const { app, getAnalyticsRawData } = await createAnalyticsTestApp();

    const response = await app.inject({
      method: "GET",
      url: "/api/analytics",
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "Unauthorized" });
    expect(getAnalyticsRawData).not.toHaveBeenCalled();

    await app.close();
  });

  it("returns 400 when query parameters are invalid", async () => {
    const { app, getAnalyticsRawData } = await createAnalyticsTestApp();

    const badRepoRes = await app.inject({
      method: "GET",
      url: "/api/analytics?repoId=not-a-uuid",
      headers: makeAuthHeader(),
    });
    expect(badRepoRes.statusCode).toBe(400);

    const badDateRangeRes = await app.inject({
      method: "GET",
      url: "/api/analytics?from=2026-12-10T00:00:00Z&to=2026-12-01T00:00:00Z",
      headers: makeAuthHeader(),
    });
    expect(badDateRangeRes.statusCode).toBe(400);
    expect(getAnalyticsRawData).not.toHaveBeenCalled();

    await app.close();
  });

  it("returns 200 with tenant-scoped AnalyticsResponse when authenticated", async () => {
    const { app, getAnalyticsRawData } = await createAnalyticsTestApp({
      reviews: [
        {
          id: "rev-1",
          status: "completed",
          startedAt: "2026-12-01T10:00:00.000Z",
          finishedAt: "2026-12-01T10:00:15.000Z",
          createdAt: "2026-12-01T10:00:00.000Z",
        },
      ],
      comments: [
        {
          id: "c-1",
          reviewId: "rev-1",
          category: "bug",
          createdAt: "2026-12-01T10:00:10.000Z",
          reaction: "thumbs_up",
          resolved: false,
          lineChangedAfter: false,
        },
      ],
    });

    const response = await app.inject({
      method: "GET",
      url: `/api/analytics?repoId=${REPO_ID}&from=2026-11-01T00:00:00Z&to=2026-12-31T23:59:59Z`,
      headers: makeAuthHeader(USER_ID),
    });

    expect(response.statusCode).toBe(200);
    expect(getAnalyticsRawData).toHaveBeenCalledOnce();
    expect(getAnalyticsRawData).toHaveBeenCalledWith(USER_ID, {
      repoId: REPO_ID,
      from: "2026-11-01T00:00:00Z",
      to: "2026-12-31T23:59:59Z",
    });

    const body = response.json();
    expect(analyticsResponseSchema.safeParse(body).success).toBe(true);
    expect(body.kpis).toEqual({
      totalReviews: 1,
      totalComments: 1,
      acceptanceRate: 100,
      avgCommentsPerPr: 1,
      avgReviewDurationSec: 15,
      successRate: 100,
    });

    await app.close();
  });
});
