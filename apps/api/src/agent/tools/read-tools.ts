import { tool } from "ai";
import { z } from "zod";
import type { GitHubPrClient, PullRequestFile } from "../../github/client.js";
import type { FilterAndTruncateResult } from "../filters.js";

export const MAX_READ_LINES = 250;
export const MAX_READ_CHARS = 16_000;
export const MAX_DIFF_CHARS_SINGLE = 12_000;
export const MAX_DIFF_CHARS_BATCH = 24_000;

export interface ReadToolsContext {
  client: GitHubPrClient;
  owner: string;
  repo: string;
  commitSha: string;
  filtered: FilterAndTruncateResult;
  readFiles: Set<string>;
  fileContentCache?: Map<string, string | null>;
}

function sliceFileContent(
  content: string,
  requestedStart?: number,
  requestedEnd?: number,
): {
  content: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  truncated: boolean;
} {
  const allLines = content.split(/\r?\n/);
  const totalLines = allLines.length;

  const startLine = Math.max(1, Math.min(requestedStart ?? 1, totalLines));
  const maxEnd = Math.min(totalLines, startLine + MAX_READ_LINES - 1);
  const rawEnd = requestedEnd !== undefined ? Math.max(startLine, requestedEnd) : maxEnd;
  const endLine = Math.min(rawEnd, maxEnd);

  let truncated = endLine < (requestedEnd ? Math.min(requestedEnd, totalLines) : totalLines);

  const numberedLines: string[] = [];
  let charCount = 0;
  let actualEndLine = startLine - 1;

  for (let lineNum = startLine; lineNum <= endLine; lineNum++) {
    const formatted = `${lineNum}: ${allLines[lineNum - 1] ?? ""}`;
    if (charCount + formatted.length + 1 > MAX_READ_CHARS && numberedLines.length > 0) {
      truncated = true;
      break;
    }
    numberedLines.push(formatted);
    charCount += formatted.length + 1;
    actualEndLine = lineNum;
  }

  return {
    content: numberedLines.join("\n"),
    startLine,
    endLine: Math.max(startLine, actualEndLine),
    totalLines,
    truncated,
  };
}

function truncateText(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) {
    return { text, truncated: false };
  }
  return {
    text: `${text.slice(0, maxChars)}\n... [diff truncated at ${maxChars} chars]`,
    truncated: true,
  };
}

/**
 * Builds the Vercel AI SDK read-only tools for inspecting a PR:
 * `list_changed_files`, `get_diff`, and `read_file`.
 */
export function createReadTools(ctx: ReadToolsContext) {
  const filesByPath = new Map<string, PullRequestFile>(
    ctx.filtered.included.map((f) => [f.filename, f]),
  );
  const contentCache = ctx.fileContentCache ?? new Map<string, string | null>();

  const list_changed_files = tool({
    description:
      "List all reviewable files changed in this pull request (after excluding lockfiles, binaries, generated files, and repository ignored paths).",
    parameters: z.object({}),
    execute: async () => {
      return {
        files: ctx.filtered.included.map((f) => ({
          filename: f.filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
          changes: f.changes,
          hasPatch: Boolean(f.patch),
        })),
        totalIncluded: ctx.filtered.included.length,
        ignoredCount: ctx.filtered.ignored.length,
        truncated: ctx.filtered.truncated,
        truncatedFiles: ctx.filtered.truncatedFiles.map((f) => f.filename),
        truncationNotice: ctx.filtered.truncationNotice ?? null,
      };
    },
  });

  const get_diff = tool({
    description:
      "Get the unified diff patch for a specific changed file or for all reviewable files (subject to a safe character budget).",
    parameters: z.object({
      filePath: z
        .string()
        .optional()
        .describe("Optional path of a single changed file to inspect."),
    }),
    execute: async ({ filePath }) => {
      if (filePath) {
        const file = filesByPath.get(filePath);
        if (!file) {
          return {
            found: false,
            error: `File '${filePath}' is not in the reviewable changed files list.`,
          };
        }

        if (!file.patch) {
          return {
            found: true,
            filePath: file.filename,
            status: file.status,
            patch: null,
            note: "No textual diff patch available for this file.",
          };
        }

        const clipped = truncateText(file.patch, MAX_DIFF_CHARS_SINGLE);
        return {
          found: true,
          filePath: file.filename,
          status: file.status,
          patch: clipped.text,
          truncated: clipped.truncated,
        };
      }

      const diffs: Array<{
        filePath: string;
        status: string;
        patch: string | null;
        truncated: boolean;
      }> = [];
      const omittedFromBatch: string[] = [];
      let usedChars = 0;

      for (const file of ctx.filtered.included) {
        if (!file.patch) {
          diffs.push({
            filePath: file.filename,
            status: file.status,
            patch: null,
            truncated: false,
          });
          continue;
        }

        const remaining = MAX_DIFF_CHARS_BATCH - usedChars;
        if (remaining <= 0) {
          omittedFromBatch.push(file.filename);
          continue;
        }

        const limit = Math.min(remaining, MAX_DIFF_CHARS_SINGLE);
        const clipped = truncateText(file.patch, limit);
        diffs.push({
          filePath: file.filename,
          status: file.status,
          patch: clipped.text,
          truncated: clipped.truncated,
        });
        usedChars += clipped.text.length;
      }

      return {
        diffs,
        omittedFromBatch,
        prTruncated: ctx.filtered.truncated,
        truncationNotice: ctx.filtered.truncationNotice ?? null,
      };
    },
  });

  const read_file = tool({
    description:
      "Read the contents of a file at the PR's head commit. Use startLine and endLine (1-based, inclusive) to read specific sections and conserve tokens. Required before posting an inline comment on a file.",
    parameters: z.object({
      filePath: z.string().min(1).describe("Repository-relative path of the file to read."),
      startLine: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("1-based inclusive start line."),
      endLine: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("1-based inclusive end line (capped at 250 lines per call)."),
    }),
    execute: async ({ filePath, startLine, endLine }) => {
      let rawContent: string | null;
      if (contentCache.has(filePath)) {
        rawContent = contentCache.get(filePath) ?? null;
      } else {
        rawContent = await ctx.client.getFileContent(
          ctx.owner,
          ctx.repo,
          filePath,
          ctx.commitSha,
        );
        contentCache.set(filePath, rawContent);
      }

      if (rawContent === null) {
        return {
          found: false,
          filePath,
          error: `File '${filePath}' could not be read at commit ${ctx.commitSha}.`,
        };
      }

      ctx.readFiles.add(filePath);
      const sliced = sliceFileContent(rawContent, startLine, endLine);

      return {
        found: true,
        filePath,
        startLine: sliced.startLine,
        endLine: sliced.endLine,
        totalLines: sliced.totalLines,
        truncated: sliced.truncated,
        content: sliced.content,
      };
    },
  });

  return {
    list_changed_files,
    get_diff,
    read_file,
  };
}
