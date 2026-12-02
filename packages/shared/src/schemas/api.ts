import { z } from "zod";
import {
  commentCategorySchema,
  reactionTypeSchema,
  repoSettingsSchema,
  reviewStatusSchema,
} from "../types.js";

export const reviewListQuerySchema = z.object({
  repoId: z.string().uuid().optional(),
  status: reviewStatusSchema.optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ReviewListQuery = z.infer<typeof reviewListQuerySchema>;

export const reviewSummaryDtoSchema = z.object({
  id: z.string().uuid(),
  repoId: z.string().uuid(),
  repoFullName: z.string(),
  prNumber: z.number().int().positive(),
  prTitle: z.string(),
  prUrl: z.string(),
  commitSha: z.string(),
  status: reviewStatusSchema,
  tokensUsed: z.number().int().nonnegative(),
  truncated: z.boolean(),
  commentCount: z.number().int().nonnegative(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type ReviewSummaryDto = z.infer<typeof reviewSummaryDtoSchema>;

export const reviewListResponseSchema = z.object({
  items: z.array(reviewSummaryDtoSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});
export type ReviewListResponse = z.infer<typeof reviewListResponseSchema>;

export const commentFeedbackDtoSchema = z.object({
  reaction: reactionTypeSchema,
  resolved: z.boolean(),
  lineChangedAfter: z.boolean(),
});
export type CommentFeedbackDto = z.infer<typeof commentFeedbackDtoSchema>;

export const commentDetailDtoSchema = z.object({
  id: z.string().uuid(),
  filePath: z.string(),
  line: z.number().int().positive(),
  category: commentCategorySchema,
  body: z.string(),
  githubCommentId: z.number().int().nullable(),
  createdAt: z.string(),
  feedback: commentFeedbackDtoSchema.nullable(),
});
export type CommentDetailDto = z.infer<typeof commentDetailDtoSchema>;

export const reviewDetailDtoSchema = reviewSummaryDtoSchema.extend({
  summary: z.string().nullable(),
  errorMessage: z.string().nullable(),
  comments: z.array(commentDetailDtoSchema),
});
export type ReviewDetailDto = z.infer<typeof reviewDetailDtoSchema>;

export const repositoryDtoSchema = z.object({
  id: z.string().uuid(),
  githubRepoId: z.number().int().positive(),
  fullName: z.string(),
  isPrivate: z.boolean(),
  isActive: z.boolean(),
  installedAt: z.string(),
});
export type RepositoryDto = z.infer<typeof repositoryDtoSchema>;

export const repoSettingsResponseSchema = z.object({
  repoId: z.string().uuid(),
  repoFullName: z.string(),
  settings: repoSettingsSchema,
  updatedAt: z.string().nullable(),
});
export type RepoSettingsResponse = z.infer<typeof repoSettingsResponseSchema>;

export const rerunReviewResponseSchema = z.object({
  status: z.literal("accepted"),
  jobId: z.string().nullable(),
  reviewId: z.string().uuid(),
});
export type RerunReviewResponse = z.infer<typeof rerunReviewResponseSchema>;

export const analyticsQuerySchema = z.object({
  repoId: z.string().uuid().optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});
export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;

export const analyticsWeeklyPointSchema = z.object({
  weekStart: z.string(),
  totalReviews: z.number().int().nonnegative(),
  totalComments: z.number().int().nonnegative(),
  acceptedComments: z.number().int().nonnegative(),
  acceptanceRate: z.number().min(0).max(100),
});
export type AnalyticsWeeklyPoint = z.infer<typeof analyticsWeeklyPointSchema>;

export const analyticsCategoryBreakdownSchema = z.object({
  category: commentCategorySchema,
  totalComments: z.number().int().nonnegative(),
  acceptedComments: z.number().int().nonnegative(),
  thumbsUp: z.number().int().nonnegative(),
  thumbsDown: z.number().int().nonnegative(),
  resolved: z.number().int().nonnegative(),
  lineChangedAfter: z.number().int().nonnegative(),
  acceptanceRate: z.number().min(0).max(100),
});
export type AnalyticsCategoryBreakdown = z.infer<
  typeof analyticsCategoryBreakdownSchema
>;

export const analyticsResponseSchema = z.object({
  kpis: z.object({
    totalReviews: z.number().int().nonnegative(),
    totalComments: z.number().int().nonnegative(),
    acceptanceRate: z.number().min(0).max(100),
    avgCommentsPerPr: z.number().nonnegative(),
    avgReviewDurationSec: z.number().nonnegative(),
    successRate: z.number().min(0).max(100),
  }),
  weeklyTrends: z.array(analyticsWeeklyPointSchema),
  categoryBreakdown: z.array(analyticsCategoryBreakdownSchema),
});
export type AnalyticsResponse = z.infer<typeof analyticsResponseSchema>;
