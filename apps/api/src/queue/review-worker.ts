import {
  buildExistingCommentHints,
  computeCommentFingerprint,
  filterDuplicateComments,
} from "../agent/deduplicator.js";
import {
  runPrReviewAgent,
  type ReviewAgentLimits,
  type ReviewTelemetryEvent,
} from "../agent/runner.js";
import type { GitHubPrClient } from "../github/client.js";
import type {
  PersistableComment,
  ReviewPersistenceStore,
} from "../services/review-repository.js";
import type { PrReviewJobPayload } from "./types.js";

const MAX_SANITIZED_ERROR_LENGTH = 500;

const SECRET_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{10,}\b/g,
  /\bsk-[A-Za-z0-9\-_]{10,}\b/g,
  /-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g,
];

export interface ReviewWorkerDeps {
  store: ReviewPersistenceStore;
  createGitHubClient: (
    installationId: number,
  ) => Promise<GitHubPrClient> | GitHubPrClient;
  runAgent?: typeof runPrReviewAgent;
  limits?: ReviewAgentLimits;
  modelName?: string;
  logger?: (entry: ReviewTelemetryEvent) => void;
}

/**
 * Splits a GitHub `owner/repo` full name into validated owner and repository segments.
 */
export function parseRepoFullName(fullName: string): {
  owner: string;
  repo: string;
} {
  const parts = fullName.trim().split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`Invalid repository fullName: "${fullName}"`);
  }
  return { owner: parts[0], repo: parts[1] };
}

/**
 * Sanitizes an unknown error into a bounded, secret-free message suitable for
 * persisting in `reviews.error_message`.
 */
export function sanitizeWorkerError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "Unexpected error during PR review";

  let sanitized = raw;
  for (const pattern of SECRET_PATTERNS) {
    sanitized = sanitized.replace(pattern, "[REDACTED]");
  }

  sanitized = sanitized.replace(/\s+/g, " ").trim();
  if (sanitized.length === 0) {
    return "Unexpected error during PR review";
  }

  return sanitized.slice(0, MAX_SANITIZED_ERROR_LENGTH);
}

/**
 * Creates the pg-boss worker handler for PR review jobs.
 *
 * Lifecycle per job:
 * 1. Upsert repository metadata.
 * 2. Create a `reviews` record in `running` state.
 * 3. Load live repository settings (fresh per review, never cached).
 * 4. Load previously persisted PR comments for prompt hints and fingerprint dedup.
 * 5. Execute the review agent with live settings and deduplication hints.
 * 6. Apply defense-in-depth fingerprint filtering and atomically persist the
 *    completed review, deduplicated comments, and initial feedback rows.
 * 7. On failure, record a sanitized error message and rethrow for pg-boss retry.
 */
export function createPrReviewWorkerHandler(
  deps: ReviewWorkerDeps,
): (payload: PrReviewJobPayload) => Promise<void> {
  const executeAgent = deps.runAgent ?? runPrReviewAgent;

  return async (payload: PrReviewJobPayload): Promise<void> => {
    const { owner, repo } = parseRepoFullName(payload.repoFullName);

    const repoRecord = await deps.store.upsertRepository({
      githubRepoId: payload.githubRepoId,
      githubInstallationId: payload.installationId,
      fullName: payload.repoFullName,
      isPrivate: payload.isPrivate,
    });

    const reviewRecord = await deps.store.createReviewRun({
      repoId: repoRecord.id,
      prNumber: payload.prNumber,
      prTitle: payload.prTitle,
      prUrl: payload.prUrl,
      commitSha: payload.commitSha,
    });

    try {
      // Task 16: Always load live repository settings fresh for each review run.
      const liveSettings = await deps.store.getRepoSettings(repoRecord.id);

      // Task 8: Load existing comments on this PR for prompt hints & dedup fingerprints.
      const existingComments = await deps.store.getExistingPrComments(
        repoRecord.id,
        payload.prNumber,
      );

      const existingCommentHints = buildExistingCommentHints(existingComments);
      const existingFingerprints = new Set<string>(
        existingComments.map((c) =>
          c.fingerprint ? c.fingerprint : computeCommentFingerprint(c),
        ),
      );

      const githubClient = await deps.createGitHubClient(
        payload.installationId,
      );

      const result = await executeAgent({
        reviewId: reviewRecord.id,
        owner,
        repo,
        prNumber: payload.prNumber,
        prTitle: payload.prTitle,
        commitSha: payload.commitSha,
        githubClient,
        settings: liveSettings,
        existingCommentHints,
        limits: deps.limits,
        modelName: deps.modelName,
        logger: deps.logger,
      });

      // Defense-in-depth: filter duplicates even if the LLM ignored prompt hints.
      const uniqueComments = filterDuplicateComments(
        result.inlineComments,
        existingFingerprints,
      );

      const persistableComments: PersistableComment[] = uniqueComments.map(
        (comment) => ({
          repoId: repoRecord.id,
          prNumber: payload.prNumber,
          filePath: comment.filePath,
          line: comment.line,
          category: comment.category,
          body: comment.body,
          fingerprint: comment.fingerprint,
          githubCommentId: comment.githubCommentId,
        }),
      );

      await deps.store.completeReviewRun({
        reviewId: reviewRecord.id,
        summary: result.summary,
        githubSummaryCommentId: result.summaryCommentId,
        tokensUsed: result.telemetry.tokensUsed,
        truncated: result.telemetry.truncated,
        comments: persistableComments,
      });
    } catch (err) {
      const safeMessage = sanitizeWorkerError(err);
      try {
        await deps.store.failReviewRun(reviewRecord.id, safeMessage);
      } catch {
        // Preserve the original failure so pg-boss retries based on the root cause.
      }
      throw err;
    }
  };
}
