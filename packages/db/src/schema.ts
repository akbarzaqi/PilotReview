import type { FocusArea } from "@reviewpilot/shared";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const strictnessEnum = pgEnum("strictness_level", [
  "relaxed",
  "standard",
  "strict",
]);

export const reviewStatusEnum = pgEnum("review_status", [
  "queued",
  "running",
  "completed",
  "failed",
  "skipped",
]);

export const commentCategoryEnum = pgEnum("comment_category", [
  "security",
  "bug",
  "performance",
  "readability",
  "style",
]);

export const reactionEnum = pgEnum("reaction_type", [
  "thumbs_up",
  "thumbs_down",
  "none",
]);

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  githubUserId: bigint("github_user_id", { mode: "number" }).notNull().unique(),
  login: text("login").notNull(),
  name: text("name"),
  email: text("email"),
  avatarUrl: text("avatar_url"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const repositories = pgTable(
  "repositories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    githubRepoId: bigint("github_repo_id", { mode: "number" }).notNull().unique(),
    githubInstallationId: bigint("github_installation_id", { mode: "number" }).notNull(),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    fullName: text("full_name").notNull(),
    isPrivate: boolean("is_private").default(false).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    installedAt: timestamp("installed_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("repositories_owner_user_id_idx").on(table.ownerUserId),
    index("repositories_installation_id_idx").on(table.githubInstallationId),
  ],
);

export const settings = pgTable("settings", {
  repoId: uuid("repo_id")
    .primaryKey()
    .references(() => repositories.id, { onDelete: "cascade" }),
  focusAreas: jsonb("focus_areas")
    .$type<FocusArea[]>()
    .default(["security", "bug", "performance", "readability"])
    .notNull(),
  strictness: strictnessEnum("strictness").default("standard").notNull(),
  allowStyleComments: boolean("allow_style_comments").default(false).notNull(),
  customInstructions: text("custom_instructions").default("").notNull(),
  ignoredPaths: jsonb("ignored_paths").$type<string[]>().default([]).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    repoId: uuid("repo_id")
      .notNull()
      .references(() => repositories.id, { onDelete: "cascade" }),
    prNumber: integer("pr_number").notNull(),
    prTitle: text("pr_title").default("").notNull(),
    prUrl: text("pr_url").default("").notNull(),
    commitSha: text("commit_sha").notNull(),
    status: reviewStatusEnum("status").default("queued").notNull(),
    summary: text("summary"),
    githubSummaryCommentId: bigint("github_summary_comment_id", { mode: "number" }),
    errorMessage: text("error_message"),
    truncated: boolean("truncated").default(false).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    tokensUsed: integer("tokens_used").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("reviews_repo_created_idx").on(table.repoId, table.createdAt),
    index("reviews_repo_status_created_idx").on(table.repoId, table.status, table.createdAt),
    index("reviews_repo_pr_sha_idx").on(table.repoId, table.prNumber, table.commitSha),
    check("reviews_pr_number_positive", sql`${table.prNumber} > 0`),
    check("reviews_tokens_used_non_negative", sql`${table.tokensUsed} >= 0`),
  ],
);

export const comments = pgTable(
  "comments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    reviewId: uuid("review_id")
      .notNull()
      .references(() => reviews.id, { onDelete: "cascade" }),
    repoId: uuid("repo_id")
      .notNull()
      .references(() => repositories.id, { onDelete: "cascade" }),
    prNumber: integer("pr_number").notNull(),
    filePath: text("file_path").notNull(),
    line: integer("line").notNull(),
    category: commentCategoryEnum("category").notNull(),
    body: text("body").notNull(),
    fingerprint: text("fingerprint").notNull(),
    githubCommentId: bigint("github_comment_id", { mode: "number" }).unique(),
    githubThreadId: text("github_thread_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("comments_review_id_idx").on(table.reviewId),
    index("comments_dedup_idx").on(table.repoId, table.prNumber, table.fingerprint),
    uniqueIndex("comments_review_fingerprint_uidx").on(table.reviewId, table.fingerprint),
    check("comments_line_positive", sql`${table.line} > 0`),
  ],
);

export const feedback = pgTable("feedback", {
  commentId: uuid("comment_id")
    .primaryKey()
    .references(() => comments.id, { onDelete: "cascade" }),
  reaction: reactionEnum("reaction").default("none").notNull(),
  resolved: boolean("resolved").default(false).notNull(),
  lineChangedAfter: boolean("line_changed_after").default(false).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type UserRow = typeof users.$inferSelect;
export type RepositoryRow = typeof repositories.$inferSelect;
export type SettingsRow = typeof settings.$inferSelect;
export type ReviewRow = typeof reviews.$inferSelect;
export type CommentRow = typeof comments.$inferSelect;
export type FeedbackRow = typeof feedback.$inferSelect;
