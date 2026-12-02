import picomatch from "picomatch";
import type { PullRequestFile } from "../github/client.js";
import { countPatchLines } from "../github/diff-parser.js";

export const DEFAULT_IGNORED_PATTERNS: readonly string[] = [
  // Lockfiles
  "**/package-lock.json",
  "package-lock.json",
  "**/pnpm-lock.yaml",
  "pnpm-lock.yaml",
  "**/yarn.lock",
  "yarn.lock",
  "**/Cargo.lock",
  "Cargo.lock",
  "**/poetry.lock",
  "poetry.lock",
  "**/go.sum",
  "go.sum",
  "**/composer.lock",
  "composer.lock",
  "**/Gemfile.lock",
  "Gemfile.lock",
  "**/bun.lockb",
  "bun.lockb",
  "**/bun.lock",
  "bun.lock",

  // Minified bundles & source maps
  "**/*.min.js",
  "**/*.min.mjs",
  "**/*.min.cjs",
  "**/*.min.css",
  "**/*.map",

  // Generated / build output directories
  "dist/**",
  "**/dist/**",
  "build/**",
  "**/build/**",
  ".next/**",
  "**/.next/**",
  "coverage/**",
  "**/coverage/**",
  "node_modules/**",
  "**/node_modules/**",

  // Binaries, images, fonts, media, archives
  "**/*.{png,jpg,jpeg,gif,webp,ico,svg,bmp,tiff,avif}",
  "**/*.{woff,woff2,ttf,otf,eot}",
  "**/*.{zip,tar,gz,tgz,bz2,xz,7z,rar}",
  "**/*.{pdf,mp3,mp4,wav,mov,avi,webm}",
  "**/*.{exe,dll,so,dylib,wasm,bin,jar,class,pyc}",
];

export const DEFAULT_MAX_FILES = 40;
export const DEFAULT_MAX_DIFF_LINES = 4_000;

export interface FilterAndTruncateOptions {
  ignoredPaths?: string[];
  maxFiles?: number;
  maxDiffLines?: number;
}

export interface FilterAndTruncateResult {
  included: PullRequestFile[];
  ignored: PullRequestFile[];
  truncatedFiles: PullRequestFile[];
  truncated: boolean;
  truncationNotice?: string;
}

function normalizeUserPattern(pattern: string): string[] {
  const trimmed = pattern.trim().replace(/^\/+/, "");
  if (!trimmed) {
    return [];
  }
  if (trimmed.endsWith("/")) {
    return [`${trimmed}**`];
  }
  return [trimmed];
}

function getFileDiffLines(file: PullRequestFile): number {
  const patchLines = countPatchLines(file.patch);
  if (patchLines > 0) {
    return patchLines;
  }
  return Math.max(file.changes, file.additions + file.deletions);
}

function buildTruncationNotice(
  truncatedFiles: PullRequestFile[],
  maxFiles: number,
  maxDiffLines: number,
): string {
  const previewLimit = 10;
  const previewNames = truncatedFiles
    .slice(0, previewLimit)
    .map((f) => `\`${f.filename}\``);
  const remaining = truncatedFiles.length - previewNames.length;
  const fileList =
    remaining > 0
      ? `${previewNames.join(", ")}, and ${remaining} more`
      : previewNames.join(", ");

  return [
    "> **Note (Large PR Truncated):** This PR exceeded the review budget",
    `(max ${maxFiles} files / ${maxDiffLines} diff lines).`,
    `${truncatedFiles.length} file(s) were skipped from review: ${fileList}.`,
  ].join(" ");
}

/**
 * Filters out default-ignored files (lockfiles, binaries, minified assets, generated dirs)
 * plus repository-configured `ignoredPaths`, and truncates large PRs to stay within
 * file count and diff-line budgets.
 */
export function filterAndTruncateFiles(
  files: PullRequestFile[],
  options: FilterAndTruncateOptions = {},
): FilterAndTruncateResult {
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxDiffLines = options.maxDiffLines ?? DEFAULT_MAX_DIFF_LINES;

  const userPatterns = (options.ignoredPaths ?? []).flatMap(normalizeUserPattern);
  const allPatterns = [...DEFAULT_IGNORED_PATTERNS, ...userPatterns];

  // Compile the combined matcher once per PR to avoid O(files * patterns) recompilation.
  const isIgnored = picomatch(allPatterns, { dot: true });

  const candidates: PullRequestFile[] = [];
  const ignored: PullRequestFile[] = [];

  for (const file of files) {
    const normalizedPath = file.filename.replace(/^\/+/, "");
    if (isIgnored(normalizedPath)) {
      ignored.push(file);
    } else {
      candidates.push(file);
    }
  }

  const included: PullRequestFile[] = [];
  const truncatedFiles: PullRequestFile[] = [];
  let accumulatedDiffLines = 0;

  for (const file of candidates) {
    const fileLines = getFileDiffLines(file);
    const exceedsFileCount = included.length >= maxFiles;
    const exceedsDiffBudget =
      included.length > 0 && accumulatedDiffLines + fileLines > maxDiffLines;

    if (exceedsFileCount || exceedsDiffBudget) {
      truncatedFiles.push(file);
      continue;
    }

    if (fileLines > maxDiffLines && file.patch) {
      // Single file exceeds the entire diff budget: include a truncated slice of its patch
      // so the agent can still review the beginning rather than skipping the entire PR.
      const truncatedPatch = file.patch.split(/\r?\n/).slice(0, maxDiffLines).join("\n");
      included.push({ ...file, patch: truncatedPatch });
      accumulatedDiffLines += maxDiffLines;
      truncatedFiles.push(file);
      continue;
    }

    included.push(file);
    accumulatedDiffLines += fileLines;
  }

  const truncated = truncatedFiles.length > 0;
  const truncationNotice = truncated
    ? buildTruncationNotice(truncatedFiles, maxFiles, maxDiffLines)
    : undefined;

  return {
    included,
    ignored,
    truncatedFiles,
    truncated,
    truncationNotice,
  };
}
