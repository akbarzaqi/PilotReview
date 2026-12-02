import {
  repositories,
  settings,
  users,
  type Database,
} from "@reviewpilot/db";
import type {
  CommentCategory,
  CommentDetailDto,
  FocusArea,
  ReactionType,
  RepositoryDto,
  RepoSettingsInput,
  ReviewDetailDto,
  ReviewListQuery,
  ReviewListResponse,
  ReviewStatus,
  ReviewSummaryDto,
  StrictnessLevel,
} from "@reviewpilot/shared";

export interface UpsertUserInput {
  githubUserId: number;
  login: string;
  name?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
}

export interface AuthUserRecord {
  id: string;
  githubUserId: number;
  login: string;
  name: string | null;
  email: string | null;
  avatarUrl: string | null;
}

export interface AuthStore {
  upsertUser(input: UpsertUserInput): Promise<AuthUserRecord>;
  getUserById(userId: string): Promise<AuthUserRecord | null>;
}

export interface ReviewOwnershipRecord {
  id: string;
  repoId: string;
  ownerUserId: string | null;
  githubInstallationId: number;
  githubRepoId: number;
  repoFullName: string;
  isPrivate: boolean;
  prNumber: number;
  prTitle: string;
  prUrl: string;
  commitSha: string;
}

export interface ReviewsApiStore {
  listReviews(
    ownerUserId: string,
    query: ReviewListQuery,
  ): Promise<ReviewListResponse>;
  getReviewWithOwnership(
    reviewId: string,
  ): Promise<{ ownerUserId: string | null; review: ReviewDetailDto } | null>;
  getReviewForRerun(reviewId: string): Promise<ReviewOwnershipRecord | null>;
}

export interface RepositoryOwnershipRecord {
  id: string;
  ownerUserId: string | null;
  fullName: string;
}

export interface InstallationRepoSyncInput {
  githubRepoId: number;
  githubInstallationId: number;
  ownerGithubUserId?: number | null;
  fullName: string;
  isPrivate: boolean;
}

export interface RepositoriesApiStore {
  listRepositoriesByOwner(ownerUserId: string): Promise<RepositoryDto[]>;
  getRepositoryOwnership(
    repoId: string,
  ): Promise<RepositoryOwnershipRecord | null>;
  deleteRepository(repoId: string, ownerUserId: string): Promise<boolean>;
  upsertInstalledRepositories(
    repos: InstallationRepoSyncInput[],
  ): Promise<void>;
  deactivateInstallation(githubInstallationId: number): Promise<void>;
  deactivateRepositories(
    githubInstallationId: number,
    githubRepoIds: number[],
  ): Promise<void>;
}

export interface RepoSettingsRecord {
  settings: RepoSettingsInput;
  updatedAt: string | null;
}

export interface SettingsApiStore {
  getRepositoryOwnership(
    repoId: string,
  ): Promise<RepositoryOwnershipRecord | null>;
  getRepoSettings(repoId: string): Promise<RepoSettingsRecord | null>;
  upsertRepoSettings(
    repoId: string,
    input: RepoSettingsInput,
  ): Promise<{ settings: RepoSettingsInput; updatedAt: string }>;
}

export type DashboardStore = AuthStore &
  ReviewsApiStore &
  RepositoriesApiStore &
  SettingsApiStore;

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

function toIsoString(value: Date | string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toRequiredIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

interface ReviewSummarySqlRow {
  id: string;
  repo_id: string;
  repo_full_name: string;
  pr_number: number;
  pr_title: string;
  pr_url: string;
  commit_sha: string;
  status: ReviewStatus;
  tokens_used: number;
  truncated: boolean;
  comment_count: string | number;
  started_at: Date | string | null;
  finished_at: Date | string | null;
  created_at: Date | string;
}

interface ReviewDetailSqlRow extends ReviewSummarySqlRow {
  owner_user_id: string | null;
  summary: string | null;
  error_message: string | null;
}

interface CommentDetailSqlRow {
  id: string;
  file_path: string;
  line: number;
  category: CommentCategory;
  body: string;
  github_comment_id: string | number | null;
  created_at: Date | string;
  feedback_reaction: ReactionType | null;
  feedback_resolved: boolean | null;
  feedback_line_changed_after: boolean | null;
}

interface ReviewRerunSqlRow {
  id: string;
  repo_id: string;
  owner_user_id: string | null;
  github_installation_id: string | number;
  github_repo_id: string | number;
  repo_full_name: string;
  is_private: boolean;
  pr_number: number;
  pr_title: string;
  pr_url: string;
  commit_sha: string;
}

interface RepoRowSql {
  id: string;
  github_repo_id: string | number;
  full_name: string;
  is_private: boolean;
  is_active: boolean;
  installed_at: Date | string;
}

interface SettingsRowSql {
  focus_areas: FocusArea[];
  strictness: StrictnessLevel;
  allow_style_comments: boolean;
  custom_instructions: string;
  ignored_paths: string[];
  updated_at: Date | string;
}

function mapSummaryRow(row: ReviewSummarySqlRow): ReviewSummaryDto {
  return {
    id: row.id,
    repoId: row.repo_id,
    repoFullName: row.repo_full_name,
    prNumber: Number(row.pr_number),
    prTitle: row.pr_title,
    prUrl: row.pr_url,
    commitSha: row.commit_sha,
    status: row.status,
    tokensUsed: Number(row.tokens_used),
    truncated: Boolean(row.truncated),
    commentCount: Number(row.comment_count),
    startedAt: toIsoString(row.started_at),
    finishedAt: toIsoString(row.finished_at),
    createdAt: toRequiredIsoString(row.created_at),
  };
}

/**
 * Drizzle ORM + parameterized PostgreSQL implementation of the dashboard store.
 * Every tenant-scoped query enforces `owner_user_id` isolation and bounded pagination.
 */
export function createDrizzleDashboardStore(db: Database): DashboardStore {
  const client = db.$client as unknown as PgClientLike;

  return {
    async upsertUser(input: UpsertUserInput): Promise<AuthUserRecord> {
      const now = new Date();
      const [row] = await db
        .insert(users)
        .values({
          githubUserId: input.githubUserId,
          login: input.login,
          name: input.name ?? null,
          email: input.email ?? null,
          avatarUrl: input.avatarUrl ?? null,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: users.githubUserId,
          set: {
            login: input.login,
            name: input.name ?? null,
            email: input.email ?? null,
            avatarUrl: input.avatarUrl ?? null,
            updatedAt: now,
          },
        })
        .returning();

      if (!row) {
        throw new Error("Failed to upsert user record");
      }

      return {
        id: row.id,
        githubUserId: Number(row.githubUserId),
        login: row.login,
        name: row.name,
        email: row.email,
        avatarUrl: row.avatarUrl,
      };
    },

    async getUserById(userId: string): Promise<AuthUserRecord | null> {
      const result = await client.query<{
        id: string;
        github_user_id: string | number;
        login: string;
        name: string | null;
        email: string | null;
        avatar_url: string | null;
      }>(
        `SELECT id, github_user_id, login, name, email, avatar_url
         FROM users
         WHERE id = $1
         LIMIT 1`,
        [userId],
      );

      const row = result.rows[0];
      if (!row) {
        return null;
      }

      return {
        id: row.id,
        githubUserId: Number(row.github_user_id),
        login: row.login,
        name: row.name,
        email: row.email,
        avatarUrl: row.avatar_url,
      };
    },

    async listReviews(
      ownerUserId: string,
      query: ReviewListQuery,
    ): Promise<ReviewListResponse> {
      const limit = Math.min(Math.max(1, query.limit), 100);
      const offset = Math.max(0, query.offset);

      const conditions: string[] = ["repo.owner_user_id = $1"];
      const params: unknown[] = [ownerUserId];

      if (query.repoId) {
        params.push(query.repoId);
        conditions.push(`r.repo_id = $${params.length}`);
      }
      if (query.status) {
        params.push(query.status);
        conditions.push(`r.status = $${params.length}`);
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

      const countResult = await client.query<{ total: string | number }>(
        `SELECT COUNT(*)::int AS total
         FROM reviews r
         INNER JOIN repositories repo ON repo.id = r.repo_id
         WHERE ${whereClause}`,
        params,
      );
      const total = Number(countResult.rows[0]?.total ?? 0);

      const listParams = [...params, limit, offset];
      const limitPlaceholder = `$${params.length + 1}`;
      const offsetPlaceholder = `$${params.length + 2}`;

      const itemsResult = await client.query<ReviewSummarySqlRow>(
        `SELECT
           r.id,
           r.repo_id,
           repo.full_name AS repo_full_name,
           r.pr_number,
           r.pr_title,
           r.pr_url,
           r.commit_sha,
           r.status,
           r.tokens_used,
           r.truncated,
           r.started_at,
           r.finished_at,
           r.created_at,
           COALESCE(c.comment_count, 0)::int AS comment_count
         FROM reviews r
         INNER JOIN repositories repo ON repo.id = r.repo_id
         LEFT JOIN (
           SELECT review_id, COUNT(*)::int AS comment_count
           FROM comments
           GROUP BY review_id
         ) c ON c.review_id = r.id
         WHERE ${whereClause}
         ORDER BY r.created_at DESC, r.id DESC
         LIMIT ${limitPlaceholder}
         OFFSET ${offsetPlaceholder}`,
        listParams,
      );

      return {
        items: itemsResult.rows.map(mapSummaryRow),
        total,
        limit,
        offset,
      };
    },

    async getReviewWithOwnership(
      reviewId: string,
    ): Promise<{ ownerUserId: string | null; review: ReviewDetailDto } | null> {
      const reviewResult = await client.query<ReviewDetailSqlRow>(
        `SELECT
           r.id,
           r.repo_id,
           repo.owner_user_id,
           repo.full_name AS repo_full_name,
           r.pr_number,
           r.pr_title,
           r.pr_url,
           r.commit_sha,
           r.status,
           r.summary,
           r.error_message,
           r.tokens_used,
           r.truncated,
           r.started_at,
           r.finished_at,
           r.created_at,
           0 AS comment_count
         FROM reviews r
         INNER JOIN repositories repo ON repo.id = r.repo_id
         WHERE r.id = $1
         LIMIT 1`,
        [reviewId],
      );

      const row = reviewResult.rows[0];
      if (!row) {
        return null;
      }

      const commentsResult = await client.query<CommentDetailSqlRow>(
        `SELECT
           c.id,
           c.file_path,
           c.line,
           c.category,
           c.body,
           c.github_comment_id,
           c.created_at,
           f.reaction AS feedback_reaction,
           f.resolved AS feedback_resolved,
           f.line_changed_after AS feedback_line_changed_after
         FROM comments c
         LEFT JOIN feedback f ON f.comment_id = c.id
         WHERE c.review_id = $1
         ORDER BY c.created_at ASC, c.id ASC`,
        [reviewId],
      );

      const mappedComments: CommentDetailDto[] = commentsResult.rows.map((c) => ({
        id: c.id,
        filePath: c.file_path,
        line: Number(c.line),
        category: c.category,
        body: c.body,
        githubCommentId:
          c.github_comment_id !== null ? Number(c.github_comment_id) : null,
        createdAt: toRequiredIsoString(c.created_at),
        feedback:
          c.feedback_reaction !== null
            ? {
                reaction: c.feedback_reaction,
                resolved: Boolean(c.feedback_resolved),
                lineChangedAfter: Boolean(c.feedback_line_changed_after),
              }
            : null,
      }));

      const summary = mapSummaryRow({
        ...row,
        comment_count: mappedComments.length,
      });

      return {
        ownerUserId: row.owner_user_id,
        review: {
          ...summary,
          summary: row.summary,
          errorMessage: row.error_message,
          comments: mappedComments,
        },
      };
    },

    async getReviewForRerun(
      reviewId: string,
    ): Promise<ReviewOwnershipRecord | null> {
      const result = await client.query<ReviewRerunSqlRow>(
        `SELECT
           r.id,
           r.repo_id,
           repo.owner_user_id,
           repo.github_installation_id,
           repo.github_repo_id,
           repo.full_name AS repo_full_name,
           repo.is_private,
           r.pr_number,
           r.pr_title,
           r.pr_url,
           r.commit_sha
         FROM reviews r
         INNER JOIN repositories repo ON repo.id = r.repo_id
         WHERE r.id = $1
         LIMIT 1`,
        [reviewId],
      );

      const row = result.rows[0];
      if (!row) {
        return null;
      }

      return {
        id: row.id,
        repoId: row.repo_id,
        ownerUserId: row.owner_user_id,
        githubInstallationId: Number(row.github_installation_id),
        githubRepoId: Number(row.github_repo_id),
        repoFullName: row.repo_full_name,
        isPrivate: Boolean(row.is_private),
        prNumber: Number(row.pr_number),
        prTitle: row.pr_title,
        prUrl: row.pr_url,
        commitSha: row.commit_sha,
      };
    },

    async listRepositoriesByOwner(
      ownerUserId: string,
    ): Promise<RepositoryDto[]> {
      const result = await client.query<RepoRowSql>(
        `SELECT id, github_repo_id, full_name, is_private, is_active, installed_at
         FROM repositories
         WHERE owner_user_id = $1
         ORDER BY installed_at DESC, id DESC`,
        [ownerUserId],
      );

      return result.rows.map((row) => ({
        id: row.id,
        githubRepoId: Number(row.github_repo_id),
        fullName: row.full_name,
        isPrivate: Boolean(row.is_private),
        isActive: Boolean(row.is_active),
        installedAt: toRequiredIsoString(row.installed_at),
      }));
    },

    async getRepositoryOwnership(
      repoId: string,
    ): Promise<RepositoryOwnershipRecord | null> {
      const result = await client.query<{
        id: string;
        owner_user_id: string | null;
        full_name: string;
      }>(
        `SELECT id, owner_user_id, full_name
         FROM repositories
         WHERE id = $1
         LIMIT 1`,
        [repoId],
      );

      const row = result.rows[0];
      if (!row) {
        return null;
      }

      return {
        id: row.id,
        ownerUserId: row.owner_user_id,
        fullName: row.full_name,
      };
    },

    async deleteRepository(
      repoId: string,
      ownerUserId: string,
    ): Promise<boolean> {
      // Relies on ON DELETE CASCADE for settings, reviews, comments, and feedback.
      const result = await client.query<{ id: string }>(
        `DELETE FROM repositories
         WHERE id = $1 AND owner_user_id = $2
         RETURNING id`,
        [repoId, ownerUserId],
      );
      return (result.rowCount ?? result.rows.length) > 0;
    },

    async upsertInstalledRepositories(
      repos: InstallationRepoSyncInput[],
    ): Promise<void> {
      if (repos.length === 0) {
        return;
      }

      const now = new Date();
      for (const repo of repos) {
        let ownerUserId: string | null = null;
        if (repo.ownerGithubUserId) {
          const ownerResult = await client.query<{ id: string }>(
            `SELECT id FROM users WHERE github_user_id = $1 LIMIT 1`,
            [repo.ownerGithubUserId],
          );
          ownerUserId = ownerResult.rows[0]?.id ?? null;
        }

        await db
          .insert(repositories)
          .values({
            githubRepoId: repo.githubRepoId,
            githubInstallationId: repo.githubInstallationId,
            ownerUserId,
            fullName: repo.fullName,
            isPrivate: repo.isPrivate,
            isActive: true,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: repositories.githubRepoId,
            set: {
              githubInstallationId: repo.githubInstallationId,
              ...(ownerUserId ? { ownerUserId } : {}),
              fullName: repo.fullName,
              isPrivate: repo.isPrivate,
              isActive: true,
              updatedAt: now,
            },
          });
      }
    },

    async deactivateInstallation(githubInstallationId: number): Promise<void> {
      await client.query(
        `UPDATE repositories
         SET is_active = false, updated_at = NOW()
         WHERE github_installation_id = $1`,
        [githubInstallationId],
      );
    },

    async deactivateRepositories(
      githubInstallationId: number,
      githubRepoIds: number[],
    ): Promise<void> {
      if (githubRepoIds.length === 0) {
        return;
      }
      await client.query(
        `UPDATE repositories
         SET is_active = false, updated_at = NOW()
         WHERE github_installation_id = $1
           AND github_repo_id = ANY($2::bigint[])`,
        [githubInstallationId, githubRepoIds],
      );
    },

    async getRepoSettings(repoId: string): Promise<RepoSettingsRecord | null> {
      const result = await client.query<SettingsRowSql>(
        `SELECT focus_areas, strictness, allow_style_comments, custom_instructions, ignored_paths, updated_at
         FROM settings
         WHERE repo_id = $1
         LIMIT 1`,
        [repoId],
      );

      const row = result.rows[0];
      if (!row) {
        return null;
      }

      return {
        settings: {
          focusAreas: row.focus_areas,
          strictness: row.strictness,
          allowStyleComments: Boolean(row.allow_style_comments),
          customInstructions: row.custom_instructions,
          ignoredPaths: row.ignored_paths,
        },
        updatedAt: toIsoString(row.updated_at),
      };
    },

    async upsertRepoSettings(
      repoId: string,
      input: RepoSettingsInput,
    ): Promise<{ settings: RepoSettingsInput; updatedAt: string }> {
      const now = new Date();
      const [row] = await db
        .insert(settings)
        .values({
          repoId,
          focusAreas: input.focusAreas,
          strictness: input.strictness,
          allowStyleComments: input.allowStyleComments,
          customInstructions: input.customInstructions,
          ignoredPaths: input.ignoredPaths,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: settings.repoId,
          set: {
            focusAreas: input.focusAreas,
            strictness: input.strictness,
            allowStyleComments: input.allowStyleComments,
            customInstructions: input.customInstructions,
            ignoredPaths: input.ignoredPaths,
            updatedAt: now,
          },
        })
        .returning();

      if (!row) {
        throw new Error("Failed to upsert repository settings");
      }

      return {
        settings: {
          focusAreas: row.focusAreas,
          strictness: row.strictness,
          allowStyleComments: row.allowStyleComments,
          customInstructions: row.customInstructions,
          ignoredPaths: row.ignoredPaths,
        },
        updatedAt: toRequiredIsoString(row.updatedAt),
      };
    },
  };
}
