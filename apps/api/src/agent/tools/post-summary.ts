import { tool } from "ai";
import { z } from "zod";

export interface SummaryState {
  summary: string | null;
}

export interface PostSummaryContext {
  summaryState: SummaryState;
  truncated: boolean;
  truncationNotice?: string;
}

/**
 * Ensures the truncation notice is appended to a summary when the PR was truncated.
 */
export function appendTruncationNoticeIfNeeded(
  summary: string,
  truncated: boolean,
  truncationNotice?: string,
): string {
  const trimmed = summary.trim();
  if (!truncated || !truncationNotice) {
    return trimmed;
  }
  if (trimmed.includes(truncationNotice)) {
    return trimmed;
  }
  return `${trimmed}\n\n${truncationNotice}`;
}

/**
 * Builds the `post_summary` tool, which records the final Markdown summary
 * to be posted once to the GitHub PR at the end of the review run.
 */
export function createPostSummaryTool(ctx: PostSummaryContext) {
  return tool({
    description:
      "Record the final Markdown review summary to be posted as a single summary comment on the pull request. Call this once at the end of your review.",
    parameters: z.object({
      summary: z
        .string()
        .min(1)
        .max(10_000)
        .describe("Concise Markdown summary of the PR review in English."),
    }),
    execute: async ({ summary }) => {
      ctx.summaryState.summary = appendTruncationNoticeIfNeeded(
        summary,
        ctx.truncated,
        ctx.truncationNotice,
      );

      return {
        ok: true,
        recorded: true,
      };
    },
  });
}
