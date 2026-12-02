import { z } from "zod";

export const focusAreaSchema = z.enum([
  "security",
  "bug",
  "performance",
  "readability",
]);
export type FocusArea = z.infer<typeof focusAreaSchema>;

export const strictnessLevelSchema = z.enum(["relaxed", "standard", "strict"]);
export type StrictnessLevel = z.infer<typeof strictnessLevelSchema>;

export const reviewStatusSchema = z.enum([
  "queued",
  "running",
  "completed",
  "failed",
  "skipped",
]);
export type ReviewStatus = z.infer<typeof reviewStatusSchema>;

export const commentCategorySchema = z.enum([
  "security",
  "bug",
  "performance",
  "readability",
  "style",
]);
export type CommentCategory = z.infer<typeof commentCategorySchema>;

export const reactionTypeSchema = z.enum(["thumbs_up", "thumbs_down", "none"]);
export type ReactionType = z.infer<typeof reactionTypeSchema>;

export const repoSettingsSchema = z.object({
  focusAreas: z.array(focusAreaSchema).min(1).default(["security", "bug", "performance", "readability"]),
  strictness: strictnessLevelSchema.default("standard"),
  allowStyleComments: z.boolean().default(false),
  customInstructions: z.string().max(2000).default(""),
  ignoredPaths: z.array(z.string().min(1).max(200)).max(50).default([]),
});
export type RepoSettingsInput = z.infer<typeof repoSettingsSchema>;

export const DEFAULT_REPO_SETTINGS: RepoSettingsInput = {
  focusAreas: ["security", "bug", "performance", "readability"],
  strictness: "standard",
  allowStyleComments: false,
  customInstructions: "",
  ignoredPaths: [],
};

export const DEFAULT_AGENT_LIMITS = {
  maxSteps: 12,
  maxTokensPerReview: 30_000,
  maxCommentsPerPr: 8,
  dailyReviewLimitPerRepo: 20,
} as const;
