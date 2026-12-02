import { openai } from "@ai-sdk/openai";
import { generateText, type LanguageModel } from "ai";
import {
  DEFAULT_AGENT_LIMITS,
  DEFAULT_REPO_SETTINGS,
  type RepoSettingsInput,
} from "@reviewpilot/shared";
import type {
  GitHubPrClient,
  PostedInlineComment,
  PullRequestFile,
} from "../github/client.js";
import {
  DEFAULT_MAX_DIFF_LINES,
  DEFAULT_MAX_FILES,
  filterAndTruncateFiles,
} from "./filters.js";
import { buildReviewSystemPrompt } from "./prompts.js";
import {
  createPostInlineCommentTool,
  formatInlineCommentBody,
  type StagedInlineComment,
} from "./tools/post-inline-comment.js";
import {
  appendTruncationNoticeIfNeeded,
  createPostSummaryTool,
  type SummaryState,
} from "./tools/post-summary.js";
import { createReadTools } from "./tools/read-tools.js";

export interface ReviewAgentLimits {
  maxSteps?: number;
  maxTokensPerReview?: number;
  maxCommentsPerPr?: number;
  maxFiles?: number;
  maxDiffLines?: number;
}

export interface ReviewTelemetryEvent {
  event: "pr_review_completed";
  reviewId: string;
  toolCalls: string[];
  durationMs: number;
  tokensUsed: number;
  truncated: boolean;
  inlineCommentsCount: number;
  stepsExecuted: number;
  budgetExceeded: boolean;
  fallbackSummaryUsed: boolean;
}

export interface RunPrReviewInput {
  reviewId: string;
  owner: string;
  repo: string;
  prNumber: number;
  prTitle?: string;
  commitSha: string;
  githubClient: GitHubPrClient;
  settings?: Partial<RepoSettingsInput>;
  existingCommentHints?: string[];
  model?: LanguageModel;
  modelName?: string;
  limits?: ReviewAgentLimits;
  logger?: (entry: ReviewTelemetryEvent) => void;
}

export interface PostedReviewCommentRecord extends StagedInlineComment {
  githubCommentId: number;
}

export interface RunPrReviewResult {
  reviewId: string;
  summary: string;
  summaryCommentId: number;
  inlineComments: PostedReviewCommentRecord[];
  telemetry: ReviewTelemetryEvent;
}

function defaultLogger(entry: ReviewTelemetryEvent): void {
  console.log(JSON.stringify(entry));
}

function safeUsageTokens(usage?: {
  totalTokens?: number;
  promptTokens?: number;
  completionTokens?: number;
}): number {
  if (!usage) {
    return 0;
  }
  if (typeof usage.totalTokens === "number" && Number.isFinite(usage.totalTokens)) {
    return usage.totalTokens;
  }
  const prompt =
    typeof usage.promptTokens === "number" && Number.isFinite(usage.promptTokens)
      ? usage.promptTokens
      : 0;
  const completion =
    typeof usage.completionTokens === "number" && Number.isFinite(usage.completionTokens)
      ? usage.completionTokens
      : 0;
  return prompt + completion;
}

function isAbortError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  return err.name === "AbortError" || err.message.toLowerCase().includes("abort");
}

function buildFallbackSummary(params: {
  prNumber: number;
  reviewedFilesCount: number;
  stagedComments: StagedInlineComment[];
  budgetExceeded: boolean;
  truncated: boolean;
  truncationNotice?: string;
}): string {
  const reason = params.budgetExceeded
    ? "The review reached the configured token budget before finalizing a full narrative summary."
    : "The review reached the step limit before generating a custom summary.";

  const findingsLine =
    params.stagedComments.length > 0
      ? `PilotReview posted **${params.stagedComments.length}** inline comment(s) across the inspected files.`
      : "No blocking issues were flagged in the inspected changes.";

  const base = [
    `## PilotReview Summary (PR #${params.prNumber})`,
    "",
    `Inspected **${params.reviewedFilesCount}** reviewable file(s). ${findingsLine}`,
    "",
    `_${reason}_`,
  ].join("\n");

  return appendTruncationNoticeIfNeeded(base, params.truncated, params.truncationNotice);
}

/**
 * Runs the PilotReview PR review agent end-to-end:
 * filters PR files, executes the bounded LLM tool-calling loop, enforces grounding & budgets,
 * posts staged inline comments + 1 summary comment, and emits structured JSON telemetry.
 */
export async function runPrReviewAgent(
  input: RunPrReviewInput,
): Promise<RunPrReviewResult> {
  const startedAt = Date.now();
  const log = input.logger ?? defaultLogger;

  const settings: RepoSettingsInput = {
    ...DEFAULT_REPO_SETTINGS,
    ...input.settings,
  };

  const maxSteps = input.limits?.maxSteps ?? DEFAULT_AGENT_LIMITS.maxSteps;
  const maxTokensPerReview =
    input.limits?.maxTokensPerReview ?? DEFAULT_AGENT_LIMITS.maxTokensPerReview;
  const maxCommentsPerPr =
    input.limits?.maxCommentsPerPr ?? DEFAULT_AGENT_LIMITS.maxCommentsPerPr;
  const maxFiles = input.limits?.maxFiles ?? DEFAULT_MAX_FILES;
  const maxDiffLines = input.limits?.maxDiffLines ?? DEFAULT_MAX_DIFF_LINES;

  const rawFiles = await input.githubClient.listChangedFiles(
    input.owner,
    input.repo,
    input.prNumber,
  );

  const filtered = filterAndTruncateFiles(rawFiles, {
    ignoredPaths: settings.ignoredPaths,
    maxFiles,
    maxDiffLines,
  });

  // Short-circuit when no reviewable files remain (saves LLM tokens & latency).
  if (filtered.included.length === 0) {
    const emptySummary = [
      `## PilotReview Summary (PR #${input.prNumber})`,
      "",
      `No reviewable files were found in this PR (${filtered.ignored.length} file(s) matched ignore rules).`,
    ].join("\n");

    const { githubCommentId } = await input.githubClient.postSummaryComment(
      input.owner,
      input.repo,
      input.prNumber,
      emptySummary,
    );

    const telemetry: ReviewTelemetryEvent = {
      event: "pr_review_completed",
      reviewId: input.reviewId,
      toolCalls: [],
      durationMs: Date.now() - startedAt,
      tokensUsed: 0,
      truncated: filtered.truncated,
      inlineCommentsCount: 0,
      stepsExecuted: 0,
      budgetExceeded: false,
      fallbackSummaryUsed: false,
    };
    log(telemetry);

    return {
      reviewId: input.reviewId,
      summary: emptySummary,
      summaryCommentId: githubCommentId,
      inlineComments: [],
      telemetry,
    };
  }

  const filesByPath = new Map<string, PullRequestFile>(
    filtered.included.map((f) => [f.filename, f]),
  );
  const readFiles = new Set<string>();
  const stagedComments: StagedInlineComment[] = [];
  const summaryState: SummaryState = { summary: null };

  const readTools = createReadTools({
    client: input.githubClient,
    owner: input.owner,
    repo: input.repo,
    commitSha: input.commitSha,
    filtered,
    readFiles,
  });

  const tools = {
    ...readTools,
    post_inline_comment: createPostInlineCommentTool({
      filesByPath,
      readFiles,
      settings,
      stagedComments,
      maxComments: maxCommentsPerPr,
    }),
    post_summary: createPostSummaryTool({
      summaryState,
      truncated: filtered.truncated,
      truncationNotice: filtered.truncationNotice,
    }),
  };

  const system = buildReviewSystemPrompt(settings, {
    maxComments: maxCommentsPerPr,
    existingCommentHints: input.existingCommentHints,
  });

  const prompt = [
    `Review Pull Request #${input.prNumber} in ${input.owner}/${input.repo}.`,
    input.prTitle ? `Title: ${input.prTitle}` : undefined,
    `Head commit SHA: ${input.commitSha}`,
    `There are ${filtered.included.length} reviewable changed file(s).`,
    "Begin by calling list_changed_files, inspect diffs, read files before commenting, and finish by calling post_summary.",
  ]
    .filter(Boolean)
    .join("\n");

  const model: LanguageModel =
    input.model ?? openai(input.modelName ?? process.env.OPENAI_MODEL ?? "gpt-4o-mini");

  const abortController = new AbortController();
  const toolCalls: string[] = [];
  let tokensUsed = 0;
  let stepsExecuted = 0;
  let budgetExceeded = false;

  try {
    await generateText({
      model,
      system,
      prompt,
      tools,
      maxSteps,
      abortSignal: abortController.signal,
      onStepFinish: (step) => {
        stepsExecuted += 1;
        tokensUsed += safeUsageTokens(step.usage);

        for (const call of step.toolCalls) {
          toolCalls.push(call.toolName);
        }

        if (tokensUsed >= maxTokensPerReview) {
          budgetExceeded = true;
          abortController.abort();
          const abortErr = new Error("Token budget exceeded");
          abortErr.name = "AbortError";
          throw abortErr;
        }
      },
    });
  } catch (err) {
    if (!budgetExceeded || !isAbortError(err)) {
      throw err;
    }
  }

  // Post staged inline comments first (single atomic review via client).
  let postedInline: PostedInlineComment[] = [];
  if (stagedComments.length > 0) {
    postedInline = await input.githubClient.postInlineReviewComments(
      input.owner,
      input.repo,
      input.prNumber,
      input.commitSha,
      stagedComments.map((c) => ({
        filePath: c.filePath,
        line: c.line,
        body: formatInlineCommentBody(c),
      })),
    );
  }

  const postedIdByKey = new Map<string, number>(
    postedInline.map((p) => [`${p.filePath}:${p.line}`, p.githubCommentId]),
  );

  const inlineComments: PostedReviewCommentRecord[] = [];
  for (const staged of stagedComments) {
    const githubCommentId = postedIdByKey.get(`${staged.filePath}:${staged.line}`);
    if (githubCommentId !== undefined) {
      inlineComments.push({
        ...staged,
        githubCommentId,
      });
    }
  }

  const fallbackSummaryUsed = summaryState.summary === null;
  const finalSummary =
    summaryState.summary ??
    buildFallbackSummary({
      prNumber: input.prNumber,
      reviewedFilesCount: filtered.included.length,
      stagedComments,
      budgetExceeded,
      truncated: filtered.truncated,
      truncationNotice: filtered.truncationNotice,
    });

  const { githubCommentId: summaryCommentId } =
    await input.githubClient.postSummaryComment(
      input.owner,
      input.repo,
      input.prNumber,
      finalSummary,
    );

  const telemetry: ReviewTelemetryEvent = {
    event: "pr_review_completed",
    reviewId: input.reviewId,
    toolCalls,
    durationMs: Date.now() - startedAt,
    tokensUsed,
    truncated: filtered.truncated,
    inlineCommentsCount: inlineComments.length,
    stepsExecuted,
    budgetExceeded,
    fallbackSummaryUsed,
  };
  log(telemetry);

  return {
    reviewId: input.reviewId,
    summary: finalSummary,
    summaryCommentId,
    inlineComments,
    telemetry,
  };
}
