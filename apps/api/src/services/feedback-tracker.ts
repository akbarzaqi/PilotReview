import type { Database } from "@reviewpilot/db";
import type { ReactionType } from "@reviewpilot/shared";
import { z } from "zod";
import { parseValidDiffLines } from "../github/diff-parser.js";

export const LINE_CHANGE_TOLERANCE = 2;
const MAX_SYNC_WINDOW_DAYS = 365;
const MAX_SYNC_BATCH_LIMIT = 500;

export interface ActivePrComment {
  id: string;
  githubCommentId: number;
  prNumber: number;
  repoFullName: string;
  githubInstallationId: number;
  currentReaction: ReactionType;
}

export interface FeedbackStore {
  markThreadResolved(
    githubCommentIds: number[],
    resolved: boolean,
  ): Promise<number>;
  markLineChangedAfter(commentIds: string[]): Promise<number>;
  updateReaction(
    githubCommentId: number,
    reaction: ReactionType,
  ): Promise<void>;
  listActivePrComments(
    windowDays: number,
    limit: number,
  ): Promise<ActivePrComment[]>;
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

interface ActivePrCommentSqlRow {
  id: string;
  github_comment_id: string | number;
  pr_number: number;
  repo_full_name: string;
  github_installation_id: string | number;
  current_reaction: ReactionType | null;
}

/**
 * Parameterized PostgreSQL implementation of `FeedbackStore`.
 * Uses set-based upserts (`ON CONFLICT (comment_id) DO UPDATE`) for idempotency
 * and bounded queries with deterministic ordering for reaction sync batches.
 */
export function createDrizzleFeedbackStore(db: Database): FeedbackStore {
  const client = db.$client as unknown as PgClientLike;

  return {
    async markThreadResolved(
      githubCommentIds: number[],
      resolved: boolean,
    ): Promise<number> {
      const uniqueIds = Array.from(
        new Set(
          githubCommentIds.filter(
            (id) => Number.isInteger(id) && id > 0,
          ),
        ),
      );
      if (uniqueIds.length === 0) {
        return 0;
      }

      const result = await client.query<{ comment_id: string }>(
        `INSERT INTO feedback (comment_id, resolved, updated_at)
         SELECT c.id, $2, NOW()
         FROM comments c
         WHERE c.github_comment_id = ANY($1::bigint[])
         ON CONFLICT (comment_id)
         DO UPDATE SET
           resolved = EXCLUDED.resolved,
           updated_at = NOW()
         RETURNING comment_id`,
        [uniqueIds, resolved],
      );

      return result.rowCount ?? result.rows.length;
    },

    async markLineChangedAfter(commentIds: string[]): Promise<number> {
      const uniqueIds = Array.from(
        new Set(commentIds.filter((id) => typeof id === "string" && id.length > 0)),
      );
      if (uniqueIds.length === 0) {
        return 0;
      }

      const result = await client.query<{ comment_id: string }>(
        `INSERT INTO feedback (comment_id, line_changed_after, updated_at)
         SELECT c.id, true, NOW()
         FROM comments c
         WHERE c.id = ANY($1::uuid[])
         ON CONFLICT (comment_id)
         DO UPDATE SET
           line_changed_after = true,
           updated_at = NOW()
         RETURNING comment_id`,
        [uniqueIds],
      );

      return result.rowCount ?? result.rows.length;
    },

    async updateReaction(
      githubCommentId: number,
      reaction: ReactionType,
    ): Promise<void> {
      if (!Number.isInteger(githubCommentId) || githubCommentId <= 0) {
        return;
      }

      await client.query(
        `INSERT INTO feedback (comment_id, reaction, updated_at)
         SELECT c.id, $2::reaction_type, NOW()
         FROM comments c
         WHERE c.github_comment_id = $1
         ON CONFLICT (comment_id)
         DO UPDATE SET
           reaction = EXCLUDED.reaction,
           updated_at = NOW()`,
        [githubCommentId, reaction],
      );
    },

    async listActivePrComments(
      windowDays: number,
      limit: number,
    ): Promise<ActivePrComment[]> {
      const safeWindowDays = Math.min(
        Math.max(1, Math.floor(Number.isFinite(windowDays) ? windowDays : 14)),
        MAX_SYNC_WINDOW_DAYS,
      );
      const safeLimit = Math.min(
        Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 100)),
        MAX_SYNC_BATCH_LIMIT,
      );

      const result = await client.query<ActivePrCommentSqlRow>(
        `SELECT
           c.id,
           c.github_comment_id,
           c.pr_number,
           repo.full_name AS repo_full_name,
           repo.github_installation_id,
           f.reaction AS current_reaction
         FROM comments c
         INNER JOIN repositories repo ON repo.id = c.repo_id
         LEFT JOIN feedback f ON f.comment_id = c.id
         WHERE c.github_comment_id IS NOT NULL
           AND repo.is_active = true
           AND c.created_at >= NOW() - ($1::int * INTERVAL '1 day')
         ORDER BY c.created_at DESC, c.id DESC
         LIMIT $2`,
        [safeWindowDays, safeLimit],
      );

      return result.rows.map((row) => ({
        id: row.id,
        githubCommentId: Number(row.github_comment_id),
        prNumber: Number(row.pr_number),
        repoFullName: row.repo_full_name,
        githubInstallationId: Number(row.github_installation_id),
        currentReaction: row.current_reaction ?? "none",
      }));
    },
  };
}

export const reviewThreadWebhookSchema = z.object({
  action: z.enum(["resolved", "unresolved"]),
  thread: z.object({
    comments: z
      .array(
        z.object({
          id: z.number().int().positive(),
        }),
      )
      .default([]),
  }),
});

export interface ReviewThreadEventResult {
  handled: boolean;
  resolved?: boolean;
  commentIds: number[];
  updatedCount: number;
}

/**
 * Validates a GitHub `pull_request_review_thread` webhook payload and updates
 * the `resolved` feedback flag for all tracked comments in the thread.
 */
export async function handleReviewThreadEvent(
  payload: unknown,
  store: Pick<FeedbackStore, "markThreadResolved">,
): Promise<ReviewThreadEventResult> {
  const parsed = reviewThreadWebhookSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      handled: false,
      commentIds: [],
      updatedCount: 0,
    };
  }

  const resolved = parsed.data.action === "resolved";
  const commentIds = Array.from(
    new Set(parsed.data.thread.comments.map((comment) => comment.id)),
  );

  if (commentIds.length === 0) {
    return {
      handled: true,
      resolved,
      commentIds: [],
      updatedCount: 0,
    };
  }

  const updatedCount = await store.markThreadResolved(commentIds, resolved);
  return {
    handled: true,
    resolved,
    commentIds,
    updatedCount,
  };
}

export interface TrackedCommentLocation {
  id: string;
  filePath: string;
  line: number;
  lineChangedAfter?: boolean;
}

export interface ChangedDiffFile {
  filename: string;
  patch?: string;
  previousFilename?: string;
}

export interface ChangedLinesFeedbackResult {
  matchedCommentIds: string[];
  updatedCount: number;
}

/**
 * Detects previously posted comments whose target lines (within ±2 lines) were
 * modified in a subsequent commit diff, and marks `line_changed_after = true`
 * in a single batched write.
 */
export async function detectChangedLinesFeedback(
  existingComments: TrackedCommentLocation[],
  changedFiles: ChangedDiffFile[],
  store: Pick<FeedbackStore, "markLineChangedAfter">,
): Promise<ChangedLinesFeedbackResult> {
  const candidateComments = existingComments.filter(
    (comment) =>
      !comment.lineChangedAfter &&
      typeof comment.id === "string" &&
      comment.id.length > 0 &&
      Number.isInteger(comment.line) &&
      comment.line > 0,
  );

  if (candidateComments.length === 0 || changedFiles.length === 0) {
    return { matchedCommentIds: [], updatedCount: 0 };
  }

  const targetFiles = new Set(candidateComments.map((c) => c.filePath));
  const diffLinesByPath = new Map<string, Set<number>>();

  for (const file of changedFiles) {
    if (!file.patch) {
      continue;
    }
    const matchesCurrent = targetFiles.has(file.filename);
    const matchesPrevious =
      typeof file.previousFilename === "string" &&
      targetFiles.has(file.previousFilename);

    if (!matchesCurrent && !matchesPrevious) {
      continue;
    }

    const parsedLines = parseValidDiffLines(file.patch);
    if (parsedLines.size === 0) {
      continue;
    }

    if (matchesCurrent) {
      diffLinesByPath.set(file.filename, parsedLines);
    }
    if (matchesPrevious && file.previousFilename) {
      diffLinesByPath.set(file.previousFilename, parsedLines);
    }
  }

  if (diffLinesByPath.size === 0) {
    return { matchedCommentIds: [], updatedCount: 0 };
  }

  const matchedIds = new Set<string>();
  for (const comment of candidateComments) {
    const validLines = diffLinesByPath.get(comment.filePath);
    if (!validLines) {
      continue;
    }

    for (
      let offset = -LINE_CHANGE_TOLERANCE;
      offset <= LINE_CHANGE_TOLERANCE;
      offset++
    ) {
      if (validLines.has(comment.line + offset)) {
        matchedIds.add(comment.id);
        break;
      }
    }
  }

  const matchedCommentIds = Array.from(matchedIds);
  if (matchedCommentIds.length === 0) {
    return { matchedCommentIds: [], updatedCount: 0 };
  }

  const updatedCount = await store.markLineChangedAfter(matchedCommentIds);
  return { matchedCommentIds, updatedCount };
}

/**
 * Summarizes GitHub comment reactions into a net `ReactionType` based on
 * `+1` (thumbs up) vs `-1` (thumbs down) counts.
 */
export function summarizeGitHubReactions(
  reactions: Array<{ content: string }>,
): ReactionType {
  let thumbsUp = 0;
  let thumbsDown = 0;

  for (const reaction of reactions) {
    if (reaction.content === "+1") {
      thumbsUp += 1;
    } else if (reaction.content === "-1") {
      thumbsDown += 1;
    }
  }

  const net = thumbsUp - thumbsDown;
  if (net > 0) {
    return "thumbs_up";
  }
  if (net < 0) {
    return "thumbs_down";
  }
  return "none";
}
