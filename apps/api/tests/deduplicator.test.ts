import { describe, expect, it } from "vitest";
import {
  buildExistingCommentHints,
  computeCommentFingerprint,
  filterDuplicateComments,
  type FingerprintableComment,
} from "../src/agent/deduplicator.js";

describe("computeCommentFingerprint", () => {
  it("produces a deterministic 64-char SHA-256 hex digest", () => {
    const input: FingerprintableComment = {
      filePath: "src/auth/login.ts",
      line: 42,
      category: "security",
      body: "Avoid interpolating user input directly into SQL queries.",
    };

    const first = computeCommentFingerprint(input);
    const second = computeCommentFingerprint({ ...input });

    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(first).toBe(second);
  });

  it("normalizes whitespace, casing, category badge prefix, and path separators", () => {
    const a = computeCommentFingerprint({
      filePath: "src/db/query.ts",
      line: 12,
      category: "security",
      body: "Use parameterized queries to prevent SQL injection.",
    });

    const b = computeCommentFingerprint({
      filePath: "./src\\db\\query.ts",
      line: 12,
      category: "security",
      body: "  **[SECURITY]**   USE   parameterized\n\tqueries to prevent sql injection.  ",
    });

    expect(a).toBe(b);
  });

  it("buckets nearby line shifts together while separating distant lines", () => {
    const base: FingerprintableComment = {
      filePath: "src/api.ts",
      line: 11,
      category: "bug",
      body: "Null pointer dereference when user is undefined.",
    };

    const shiftedNearby = computeCommentFingerprint({ ...base, line: 14 });
    const distantLine = computeCommentFingerprint({ ...base, line: 50 });

    expect(computeCommentFingerprint(base)).toBe(shiftedNearby);
    expect(computeCommentFingerprint(base)).not.toBe(distantLine);
  });

  it("produces distinct fingerprints when category or body differs", () => {
    const base: FingerprintableComment = {
      filePath: "src/api.ts",
      line: 20,
      category: "bug",
      body: "Unhandled promise rejection in handler.",
    };

    const differentCategory = computeCommentFingerprint({
      ...base,
      category: "performance",
    });
    const differentBody = computeCommentFingerprint({
      ...base,
      body: "Missing input validation on query parameter.",
    });

    expect(computeCommentFingerprint(base)).not.toBe(differentCategory);
    expect(computeCommentFingerprint(base)).not.toBe(differentBody);
  });
});

describe("buildExistingCommentHints", () => {
  it("formats concise hints, strips category badges, and truncates long bodies", () => {
    const longBody =
      "**[PERFORMANCE]** " +
      "This loop performs an N+1 database query on every iteration which causes severe latency spikes under load when processing large batches of records.";

    const hints = buildExistingCommentHints([
      {
        filePath: "./src/worker.ts",
        line: 33,
        category: "performance",
        body: longBody,
      },
      {
        filePath: "src/auth.ts",
        line: 8,
        category: "security",
        body: "Missing CSRF\n   token check.",
      },
    ]);

    expect(hints).toHaveLength(2);
    expect(hints[0]).toMatch(/^\[performance\] src\/worker\.ts:33 — /);
    expect(hints[0]).not.toContain("**[PERFORMANCE]**");
    expect(hints[0]!.endsWith("…")).toBe(true);
    expect(hints[1]).toBe(
      "[security] src/auth.ts:8 — Missing CSRF token check.",
    );
  });

  it("deduplicates identical hints and respects maxHints cap", () => {
    const existing: FingerprintableComment[] = [
      { filePath: "a.ts", line: 1, category: "bug", body: "Issue one" },
      { filePath: "a.ts", line: 1, category: "bug", body: "Issue one" },
      { filePath: "b.ts", line: 2, category: "bug", body: "Issue two" },
      { filePath: "c.ts", line: 3, category: "bug", body: "Issue three" },
    ];

    const hints = buildExistingCommentHints(existing, 2);

    expect(hints).toEqual([
      "[bug] a.ts:1 — Issue one",
      "[bug] b.ts:2 — Issue two",
    ]);
  });

  it("returns empty array for empty input or zero cap", () => {
    expect(buildExistingCommentHints([])).toEqual([]);
    expect(
      buildExistingCommentHints(
        [{ filePath: "a.ts", line: 1, category: "bug", body: "x" }],
        0,
      ),
    ).toEqual([]);
  });
});

describe("filterDuplicateComments", () => {
  it("filters out existing fingerprints and intra-batch duplicates without mutating input set", () => {
    const existingComment: FingerprintableComment = {
      filePath: "src/db.ts",
      line: 11,
      category: "security",
      body: "SQL injection risk in raw query.",
    };
    const existingFp = computeCommentFingerprint(existingComment);
    const existingSet = new Set<string>([existingFp]);

    const candidates = [
      // Duplicate of existing (with badge + whitespace + minor line shift in same bucket)
      {
        filePath: "src/db.ts",
        line: 13,
        category: "security" as const,
        body: "**[SECURITY]**  sql injection risk in raw query. ",
        githubCommentId: 101,
      },
      // New finding
      {
        filePath: "src/handler.ts",
        line: 45,
        category: "bug" as const,
        body: "Missing null check before accessing response.data.",
        githubCommentId: 102,
      },
      // Intra-batch duplicate of the new finding
      {
        filePath: "src/handler.ts",
        line: 45,
        category: "bug" as const,
        body: "missing null check before accessing response.data.",
        githubCommentId: 103,
      },
    ];

    const result = filterDuplicateComments(candidates, existingSet);

    expect(result).toHaveLength(1);
    expect(result[0]?.githubCommentId).toBe(102);
    expect(result[0]?.fingerprint).toBe(
      computeCommentFingerprint(candidates[1]!),
    );
    // Original set must not be mutated
    expect(existingSet.size).toBe(1);
  });
});
