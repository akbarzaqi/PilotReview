const HUNK_HEADER_RE = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

/**
 * Parses a unified diff patch string (as returned by the GitHub PR files API)
 * and returns the exact set of right-side (new file) line numbers that are
 * valid targets for GitHub inline PR review comments.
 */
export function parseValidDiffLines(patch: string): Set<number> {
  const validLines = new Set<number>();
  if (!patch) {
    return validLines;
  }

  const lines = patch.split(/\r?\n/);
  let currentNewLine = 0;
  let inHunk = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";

    const hunkMatch = HUNK_HEADER_RE.exec(line);
    if (hunkMatch) {
      currentNewLine = Number.parseInt(hunkMatch[1]!, 10);
      inHunk = true;
      continue;
    }

    if (!inHunk) {
      continue;
    }

    if (line.startsWith("+")) {
      validLines.add(currentNewLine);
      currentNewLine += 1;
    } else if (line.startsWith(" ")) {
      validLines.add(currentNewLine);
      currentNewLine += 1;
    } else if (line.startsWith("-")) {
      // Deleted line: exists only on the LEFT side, does not advance new-file line number.
    } else if (line.startsWith("\\")) {
      // e.g. "\ No newline at end of file" — metadata line, does not advance line number.
    } else if (line === "" && i < lines.length - 1) {
      // Occasional empty context line where leading space was stripped.
      validLines.add(currentNewLine);
      currentNewLine += 1;
    }
  }

  return validLines;
}

/**
 * Returns true if `line` is a valid right-side line number inside any hunk of `patch`.
 */
export function isLineInDiff(patch: string | undefined, line: number): boolean {
  if (!patch || !Number.isInteger(line) || line <= 0) {
    return false;
  }
  return parseValidDiffLines(patch).has(line);
}

/**
 * Counts the number of lines in a patch string for diff-budgeting calculations.
 */
export function countPatchLines(patch: string | undefined): number {
  if (!patch) {
    return 0;
  }
  let count = 1;
  for (let i = 0; i < patch.length; i++) {
    if (patch.charCodeAt(i) === 10) {
      count += 1;
    }
  }
  return count;
}
