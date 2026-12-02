import { tool } from "ai";
import { z } from "zod";
import {
  commentCategorySchema,
  DEFAULT_AGENT_LIMITS,
  type CommentCategory,
  type RepoSettingsInput,
} from "@reviewpilot/shared";
import type { PullRequestFile } from "../../github/client.js";
import { isLineInDiff } from "../../github/diff-parser.js";

export type CommentSeverity = "high" | "medium" | "low";

export interface StagedInlineComment {
  filePath: string;
  line: number;
  category: CommentCategory;
  severity: CommentSeverity;
  body: string;
}

export interface PostInlineCommentContext {
  filesByPath: Map<string, PullRequestFile>;
  readFiles: Set<string>;
  settings: RepoSettingsInput;
  stagedComments: StagedInlineComment[];
  maxComments?: number;
}

/**
 * Formats a staged inline comment with a clear English category badge for GitHub.
 */
export function formatInlineCommentBody(comment: StagedInlineComment): string {
  const tag = comment.category.toUpperCase();
  const prefix = `**[${tag}]**`;
  if (comment.body.trimStart().startsWith(prefix)) {
    return comment.body.trim();
  }
  return `${prefix} ${comment.body.trim()}`;
}

/**
 * Builds the `post_inline_comment` tool.
 * Comments are validated and staged in memory so they can be posted atomically at the end of the run.
 */
export function createPostInlineCommentTool(ctx: PostInlineCommentContext) {
  const maxComments = ctx.maxComments ?? DEFAULT_AGENT_LIMITS.maxCommentsPerPr;

  return tool({
    description:
      "Stage an inline PR review comment on a specific file and line number. You MUST call read_file on the target file first, and the line must be inside a valid diff hunk.",
    parameters: z.object({
      filePath: z.string().min(1).describe("Repository-relative path of the changed file."),
      line: z
        .number()
        .int()
        .positive()
        .describe("1-based line number on the RIGHT (new file) side of the diff."),
      category: commentCategorySchema.describe(
        "Issue category: security, bug, performance, readability, or style.",
      ),
      severity: z
        .enum(["high", "medium", "low"])
        .default("medium")
        .describe("Impact severity of the finding."),
      body: z
        .string()
        .min(1)
        .max(2000)
        .describe("Concise, actionable explanation and suggested fix in English."),
    }),
    execute: async ({ filePath, line, category, severity, body }) => {
      // 1. Enforce strict grounding: file must have been read via read_file.
      if (!ctx.readFiles.has(filePath)) {
        return {
          ok: false,
          error: `Grounding error: you must call read_file on '${filePath}' before posting an inline comment on it.`,
        };
      }

      // 2. Enforce repo style-comment setting.
      if (category === "style" && !ctx.settings.allowStyleComments) {
        return {
          ok: false,
          error:
            "Style comments are disabled for this repository (allowStyleComments is false).",
        };
      }

      // 3. Enforce max comments per PR cap.
      if (ctx.stagedComments.length >= maxComments) {
        return {
          ok: false,
          error: `Maximum inline comments limit (${maxComments}) reached for this PR.`,
        };
      }

      // 4. Validate file exists in reviewable PR diff and line is inside a hunk.
      const file = ctx.filesByPath.get(filePath);
      if (!file) {
        return {
          ok: false,
          error: `File '${filePath}' is not part of the reviewable PR diff.`,
        };
      }

      if (!isLineInDiff(file.patch, line)) {
        return {
          ok: false,
          error: `Line ${line} in '${filePath}' is not within an active diff hunk. Choose a valid right-side line number from get_diff.`,
        };
      }

      // 5. Prevent duplicate comment on the exact same file + line in a single run.
      const alreadyStaged = ctx.stagedComments.some(
        (c) => c.filePath === filePath && c.line === line,
      );
      if (alreadyStaged) {
        return {
          ok: false,
          error: `An inline comment has already been staged for '${filePath}' at line ${line}.`,
        };
      }

      ctx.stagedComments.push({
        filePath,
        line,
        category,
        severity,
        body: body.trim(),
      });

      return {
        ok: true,
        stagedCount: ctx.stagedComments.length,
        remaining: maxComments - ctx.stagedComments.length,
      };
    },
  });
}
