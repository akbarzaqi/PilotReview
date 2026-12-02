import { createHash } from "node:crypto";
import type { CommentCategory } from "@reviewpilot/shared";

export interface FingerprintableComment {
  filePath: string;
  line: number;
  category: CommentCategory;
  body: string;
}

const LINE_BUCKET_SIZE = 5;
const MAX_NORMALIZED_BODY_LENGTH = 240;
const DEFAULT_MAX_HINTS = 30;
const MAX_HINT_SNIPPET_LENGTH = 120;

const CATEGORY_BADGE_PREFIX_RE = /^\s*\*\*\[[A-Z_]+\]\*\*\s*/i;

function normalizeFilePath(filePath: string): string {
  return filePath
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+/g, "/");
}

function normalizeCommentBody(body: string): string {
  return body
    .replace(CATEGORY_BADGE_PREFIX_RE, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NORMALIZED_BODY_LENGTH);
}

function computeLineBucket(line: number): number {
  const safeLine = Number.isFinite(line) ? Math.max(1, Math.trunc(line)) : 1;
  return Math.floor((safeLine - 1) / LINE_BUCKET_SIZE);
}

/**
 * Computes a deterministic SHA-256 hex fingerprint for an inline PR review comment.
 * Normalizes file path separators, strips optional category prefixes, collapses
 * whitespace/casing, and buckets nearby lines so small line shifts on PR updates
 * (`synchronize`) still match previously posted comments.
 */
export function computeCommentFingerprint(
  input: FingerprintableComment,
): string {
  const normalizedPath = normalizeFilePath(input.filePath);
  const lineBucket = computeLineBucket(input.line);
  const normalizedBody = normalizeCommentBody(input.body);

  const canonical = `${normalizedPath}\0${lineBucket}\0${input.category}\0${normalizedBody}`;
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/**
 * Formats previously posted PR comments into concise, bounded system-prompt hints
 * so the review agent avoids repeating already-reported findings on PR updates.
 */
export function buildExistingCommentHints(
  existing: FingerprintableComment[],
  maxHints: number = DEFAULT_MAX_HINTS,
): string[] {
  const cap = Math.max(0, Math.trunc(maxHints));
  if (cap === 0 || existing.length === 0) {
    return [];
  }

  const hints: string[] = [];
  const seenHints = new Set<string>();

  for (const comment of existing) {
    if (hints.length >= cap) {
      break;
    }

    const cleanedBody = comment.body
      .replace(CATEGORY_BADGE_PREFIX_RE, "")
      .replace(/\s+/g, " ")
      .trim();

    if (cleanedBody.length === 0) {
      continue;
    }

    const snippet =
      cleanedBody.length > MAX_HINT_SNIPPET_LENGTH
        ? `${cleanedBody.slice(0, MAX_HINT_SNIPPET_LENGTH - 1).trimEnd()}…`
        : cleanedBody;

    const normalizedPath = normalizeFilePath(comment.filePath);
    const hint = `[${comment.category}] ${normalizedPath}:${comment.line} — ${snippet}`;

    if (!seenHints.has(hint)) {
      seenHints.add(hint);
      hints.push(hint);
    }
  }

  return hints;
}

/**
 * Filters out candidate comments whose fingerprint matches an already-persisted
 * comment on the PR or an earlier comment in the same candidate batch, returning
 * each surviving comment with its computed `fingerprint`.
 */
export function filterDuplicateComments<T extends FingerprintableComment>(
  candidates: T[],
  existingFingerprints: ReadonlySet<string>,
): Array<T & { fingerprint: string }> {
  const seen = new Set<string>(existingFingerprints);
  const unique: Array<T & { fingerprint: string }> = [];

  for (const candidate of candidates) {
    const fingerprint = computeCommentFingerprint(candidate);
    if (seen.has(fingerprint)) {
      continue;
    }
    seen.add(fingerprint);
    unique.push({
      ...candidate,
      fingerprint,
    });
  }

  return unique;
}
