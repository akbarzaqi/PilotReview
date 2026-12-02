import {
  and,
  comments,
  desc,
  eq,
  feedback,
  repositories,
  reviews,
  settings,
  type Database,
} from "@reviewpilot/db";
import {
  DEFAULT_REPO_SETTINGS,
  type CommentCategory,
  type RepoSettingsInput,
} from "@reviewpilot/shared";

const MAX_EXISTING_PR_COMMENTS = 200;
const MAX_ERROR_MESSAGE_LENGTH = 500;

export interface UpsertRepositoryInput {
  githubRepoId: number;
  githubInstallationId: number;
  fullName: string;
  isPrivate: boolean;
}

export interface ExistingPrComment {
  id: string;
  filePath: string;
  line: number;
  category: CommentCategory;
  body: string;
  fingerprint: string;
}

export interface CreateReviewRunInput {
  repoId: string;
  prNumber: number;
  prTitle: string;
  prUrl: string;
  commitSha: string;
}

export interface PersistableComment {
  repoId: string;
  prNumber: number;
  filePath: string;
  line: number;
  category: CommentCategory;
  body: string;
  fingerprint: string;
  githubCommentId: number | null;
  githubThreadId?: string | null;
}

export interface CompleteReviewRunInput {
  reviewId: string;
  summary: string;
  githubSummaryCommentId: number | null;
  tokensUsed: number;
  truncated: boolean;
  comments: PersistableComment[];
}

export interface ReviewPersistenceStore {
  upsertRepository(input: UpsertRepositoryInput): Promise<{ id: string }>;
  getRepoSettings(repoId: string): Promise<RepoSettingsInput>;
  getExistingPrComments(
    repoId: string,
    prNumber: number,
  ): Promise<ExistingPrComment[]>;
  createReviewRun(input: CreateReviewRunInput): Promise<{ id: string }>;
  completeReviewRun(input: CompleteReviewRunInput): Promise<void>;
  failReviewRun(reviewId: string, errorMessage: string): Promise<void>;
}

function cloneDefaultSettings(): RepoSettingsInput {
  return {
    focusAreas: [...DEFAULT_REPO_SETTINGS.focusAreas],
    strictness: DEFAULT_REPO_SETTINGS.strictness,
    allowStyleComments: DEFAULT_REPO_SETTINGS.allowStyleComments,
    customInstructions: DEFAULT_REPO_SETTINGS.customInstructions,
    ignoredPaths: [...DEFAULT_REPO_SETTINGS.ignoredPaths],
  };
}

/**
 * Creates a PostgreSQL-backed ReviewPersistenceStore using Drizzle ORM.
 * Uses parameterized queries, bounded reads, and short atomic transactions
 * for review completion + comment/feedback writes.
 */
export function createDrizzleReviewStore(db: Database): ReviewPersistenceStore {
  return {
    async upsertRepository(
      input: UpsertRepositoryInput,
    ): Promise<{ id: string }> {
      const now = new Date();
      const [row] = await db
        .insert(repositories)
        .values({
          githubRepoId: input.githubRepoId,
          githubInstallationId: input.githubInstallationId,
          fullName: input.fullName,
          isPrivate: input.isPrivate,
          isActive: true,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: repositories.githubRepoId,
          set: {
            githubInstallationId: input.githubInstallationId,
            fullName: input.fullName,
            isPrivate: input.isPrivate,
            isActive: true,
            updatedAt: now,
          },
        })
        .returning({ id: repositories.id });

      if (!row) {
        throw new Error(
          `Failed to upsert repository for githubRepoId=${input.githubRepoId}`,
        );
      }

      return { id: row.id };
    },

    async getRepoSettings(repoId: string): Promise<RepoSettingsInput> {
      const [row] = await db
        .select({
          focusAreas: settings.focusAreas,
          strictness: settings.strictness,
          allowStyleComments: settings.allowStyleComments,
          customInstructions: settings.customInstructions,
          ignoredPaths: settings.ignoredPaths,
        })
        .from(settings)
        .where(eq(settings.repoId, repoId))
        .limit(1);

      if (!row) {
        return cloneDefaultSettings();
      }

      return {
        focusAreas:
          row.focusAreas.length > 0
            ? [...row.focusAreas]
            : [...DEFAULT_REPO_SETTINGS.focusAreas],
        strictness: row.strictness,
        allowStyleComments: row.allowStyleComments,
        customInstructions: row.customInstructions,
        ignoredPaths: [...row.ignoredPaths],
      };
    },

    async getExistingPrComments(
      repoId: string,
      prNumber: number,
    ): Promise<ExistingPrComment[]> {
      const rows = await db
        .select({
          id: comments.id,
          filePath: comments.filePath,
          line: comments.line,
          category: comments.category,
          body: comments.body,
          fingerprint: comments.fingerprint,
        })
        .from(comments)
        .where(
          and(eq(comments.repoId, repoId), eq(comments.prNumber, prNumber)),
        )
        .orderBy(desc(comments.createdAt))
        .limit(MAX_EXISTING_PR_COMMENTS);

      return rows;
    },

    async createReviewRun(
      input: CreateReviewRunInput,
    ): Promise<{ id: string }> {
      const [row] = await db
        .insert(reviews)
        .values({
          repoId: input.repoId,
          prNumber: input.prNumber,
          prTitle: input.prTitle,
          prUrl: input.prUrl,
          commitSha: input.commitSha,
          status: "running",
          startedAt: new Date(),
          tokensUsed: 0,
        })
        .returning({ id: reviews.id });

      if (!row) {
        throw new Error(
          `Failed to create review run for repoId=${input.repoId} pr=#${input.prNumber}`,
        );
      }

      return { id: row.id };
    },

    async completeReviewRun(input: CompleteReviewRunInput): Promise<void> {
      const finishedAt = new Date();
      const safeTokensUsed = Math.max(0, Math.trunc(input.tokensUsed));

      await db.transaction(async (tx) => {
        if (input.comments.length > 0) {
          const insertedComments = await tx
            .insert(comments)
            .values(
              input.comments.map((c) => ({
                reviewId: input.reviewId,
                repoId: c.repoId,
                prNumber: c.prNumber,
                filePath: c.filePath,
                line: Math.max(1, Math.trunc(c.line)),
                category: c.category,
                body: c.body,
                fingerprint: c.fingerprint,
                githubCommentId: c.githubCommentId,
                githubThreadId: c.githubThreadId ?? null,
              })),
            )
            .onConflictDoNothing()
            .returning({ id: comments.id });

          if (insertedComments.length > 0) {
            await tx
              .insert(feedback)
              .values(
                insertedComments.map((c) => ({
                  commentId: c.id,
                  reaction: "none" as const,
                  resolved: false,
                  lineChangedAfter: false,
                })),
              )
              .onConflictDoNothing();
          }
        }

        await tx
          .update(reviews)
          .set({
            status: "completed",
            summary: input.summary,
            githubSummaryCommentId: input.githubSummaryCommentId,
            tokensUsed: safeTokensUsed,
            truncated: input.truncated,
            finishedAt,
            errorMessage: null,
          })
          .where(eq(reviews.id, input.reviewId));
      });
    },

    async failReviewRun(reviewId: string, errorMessage: string): Promise<void> {
      const boundedMessage = errorMessage
        .trim()
        .slice(0, MAX_ERROR_MESSAGE_LENGTH);

      await db
        .update(reviews)
        .set({
          status: "failed",
          errorMessage: boundedMessage || "Unknown review failure",
          finishedAt: new Date(),
        })
        .where(eq(reviews.id, reviewId));
    },
  };
}
