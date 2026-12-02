import { describe, expect, it, vi } from "vitest";
import { filterAndTruncateFiles } from "../src/agent/filters.js";
import { createReadTools, MAX_READ_LINES } from "../src/agent/tools/read-tools.js";
import type { GitHubPrClient, PullRequestFile } from "../src/github/client.js";

function makeFile(filename: string, patch = "@@ -1,1 +1,2 @@\n+const x = 1;"): PullRequestFile {
  return {
    filename,
    status: "modified",
    additions: 1,
    deletions: 0,
    changes: 1,
    patch,
  };
}

function createMockClient(files: Record<string, string>): GitHubPrClient {
  return {
    listChangedFiles: vi.fn(async () => []),
    getFileContent: vi.fn(async (_owner, _repo, path) => files[path] ?? null),
    postSummaryComment: vi.fn(async () => ({ githubCommentId: 1 })),
    postInlineReviewComments: vi.fn(async () => []),
  };
}

describe("filterAndTruncateFiles", () => {
  it("filters lockfiles, binaries, minified assets, generated dirs, and user ignoredPaths", () => {
    const files: PullRequestFile[] = [
      makeFile("src/app.ts"),
      makeFile("package-lock.json"),
      makeFile("apps/web/pnpm-lock.yaml"),
      makeFile("yarn.lock"),
      makeFile("Cargo.lock"),
      makeFile("poetry.lock"),
      makeFile("go.sum"),
      makeFile("assets/logo.png"),
      makeFile("public/bundle.min.js"),
      makeFile("public/styles.min.css"),
      makeFile("public/app.js.map"),
      makeFile("dist/index.js"),
      makeFile(".next/static/chunk.js"),
      makeFile("coverage/lcov.info"),
      makeFile("docs/architecture.md"),
      makeFile("tests/fixtures/sample.json"),
      makeFile("src/utils/math.ts"),
    ];

    const result = filterAndTruncateFiles(files, {
      ignoredPaths: ["docs/", "tests/**"],
    });

    expect(result.included.map((f) => f.filename)).toEqual([
      "src/app.ts",
      "src/utils/math.ts",
    ]);
    expect(result.ignored.length).toBe(15);
    expect(result.truncated).toBe(false);
    expect(result.truncationNotice).toBeUndefined();
  });

  it("truncates large PRs exceeding maxFiles or maxDiffLines and builds a truncation notice", () => {
    const files: PullRequestFile[] = [
      makeFile("src/a.ts", "@@ -1,1 +1,3 @@\n+a\n+b\n+c"),
      makeFile("src/b.ts", "@@ -1,1 +1,3 @@\n+a\n+b\n+c"),
      makeFile("src/c.ts", "@@ -1,1 +1,3 @@\n+a\n+b\n+c"),
      makeFile("src/d.ts", "@@ -1,1 +1,3 @@\n+a\n+b\n+c"),
    ];

    const byFiles = filterAndTruncateFiles(files, { maxFiles: 2, maxDiffLines: 1000 });
    expect(byFiles.included.map((f) => f.filename)).toEqual(["src/a.ts", "src/b.ts"]);
    expect(byFiles.truncatedFiles.map((f) => f.filename)).toEqual(["src/c.ts", "src/d.ts"]);
    expect(byFiles.truncated).toBe(true);
    expect(byFiles.truncationNotice).toContain("2 file(s) were skipped");
    expect(byFiles.truncationNotice).toContain("`src/c.ts`");

    const byLines = filterAndTruncateFiles(files, { maxFiles: 10, maxDiffLines: 6 });
    expect(byLines.included.map((f) => f.filename)).toEqual(["src/a.ts"]);
    expect(byLines.truncated).toBe(true);
    expect(byLines.truncatedFiles.length).toBe(3);
  });
});

describe("read-tools", () => {
  it("slices file lines, caps at MAX_READ_LINES, caches file reads, and tracks readFiles", async () => {
    const lines = Array.from({ length: 400 }, (_, i) => `const line${i + 1} = ${i + 1};`);
    const client = createMockClient({
      "src/large.ts": lines.join("\n"),
    });

    const filtered = filterAndTruncateFiles([makeFile("src/large.ts")]);
    const readFiles = new Set<string>();
    const tools = createReadTools({
      client,
      owner: "acme",
      repo: "demo",
      commitSha: "abc123",
      filtered,
      readFiles,
    });

    const slice = await tools.read_file.execute(
      { filePath: "src/large.ts", startLine: 10, endLine: 12 },
      { toolCallId: "t1", messages: [] },
    );

    expect(slice.found).toBe(true);
    if (slice.found) {
      expect(slice.startLine).toBe(10);
      expect(slice.endLine).toBe(12);
      expect(slice.totalLines).toBe(400);
      expect(slice.content).toBe(
        "10: const line10 = 10;\n11: const line11 = 11;\n12: const line12 = 12;",
      );
    }
    expect(readFiles.has("src/large.ts")).toBe(true);

    // Second read should reuse per-review cache and enforce MAX_READ_LINES cap.
    const capped = await tools.read_file.execute(
      { filePath: "src/large.ts", startLine: 1, endLine: 400 },
      { toolCallId: "t2", messages: [] },
    );
    expect(capped.found).toBe(true);
    if (capped.found) {
      expect(capped.endLine).toBe(MAX_READ_LINES);
      expect(capped.truncated).toBe(true);
    }
    expect(client.getFileContent).toHaveBeenCalledTimes(1);
  });
});
