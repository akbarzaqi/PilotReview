import {
  summarizeGitHubReactions,
  type FeedbackStore,
} from "../services/feedback-tracker.js";
import { parseRepoFullName } from "./review-worker.js";

export const FEEDBACK_SYNC_QUEUE = "feedback-sync";

const DEFAULT_WINDOW_DAYS = 14;
const DEFAULT_BATCH_LIMIT = 100;

export interface FeedbackSyncJobPayload {
  windowDays?: number;
  batchLimit?: number;
}

export interface GitHubCommentReaction {
  content: string;
}

export interface FetchCommentReactionsParams {
  installationId: number;
  owner: string;
  repo: string;
  githubCommentId: number;
}

export interface FeedbackSyncLogEvent {
  level: "info" | "warn" | "error";
  event: string;
  commentId?: string;
  githubCommentId?: number;
  message?: string;
}

export interface FeedbackSyncResult {
  processed: number;
  updated: number;
  unchanged: number;
  failed: number;
}

export interface FeedbackSyncDeps {
  store: Pick<FeedbackStore, "listActivePrComments" | "updateReaction">;
  fetchCommentReactions: (
    params: FetchCommentReactionsParams,
  ) => Promise<GitHubCommentReaction[]>;
  windowDays?: number;
  batchLimit?: number;
  logger?: (entry: FeedbackSyncLogEvent) => void;
}

/**
 * Creates a bounded pg-boss worker handler for periodic GitHub reaction sync.
 * Isolates per-comment errors (e.g. 404 deleted comments or transient rate limits)
 * so a single failure never aborts the rest of the batch.
 */
export function createFeedbackSyncHandler(
  deps: FeedbackSyncDeps,
): (payload?: FeedbackSyncJobPayload) => Promise<FeedbackSyncResult> {
  return async (
    payload?: FeedbackSyncJobPayload,
  ): Promise<FeedbackSyncResult> => {
    const windowDays =
      payload?.windowDays ?? deps.windowDays ?? DEFAULT_WINDOW_DAYS;
    const batchLimit =
      payload?.batchLimit ?? deps.batchLimit ?? DEFAULT_BATCH_LIMIT;

    const comments = await deps.store.listActivePrComments(
      windowDays,
      batchLimit,
    );

    let updated = 0;
    let unchanged = 0;
    let failed = 0;

    for (const comment of comments) {
      try {
        const { owner, repo } = parseRepoFullName(comment.repoFullName);
        const reactions = await deps.fetchCommentReactions({
          installationId: comment.githubInstallationId,
          owner,
          repo,
          githubCommentId: comment.githubCommentId,
        });

        const nextReaction = summarizeGitHubReactions(reactions);
        if (nextReaction === comment.currentReaction) {
          unchanged += 1;
          continue;
        }

        await deps.store.updateReaction(comment.githubCommentId, nextReaction);
        updated += 1;
      } catch (err) {
        failed += 1;
        deps.logger?.({
          level: "warn",
          event: "feedback_sync_comment_failed",
          commentId: comment.id,
          githubCommentId: comment.githubCommentId,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return {
      processed: comments.length,
      updated,
      unchanged,
      failed,
    };
  };
}
