import { MockLanguageModelV1 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import {
  runPrReviewAgent,
  type ReviewTelemetryEvent,
} from "../src/agent/runner.js";
import type {
  GitHubPrClient,
  InlineReviewCommentInput,
  PullRequestFile,
} from "../src/github/client.js";

interface MockStepResponse {
  toolCalls?: Array<{
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
  }>;
  text?: string;
  usage?: { promptTokens: number; completionTokens: number };
}

function createScriptedModel(steps: MockStepResponse[]): MockLanguageModelV1 {
  let stepIndex = 0;
  return new MockLanguageModelV1({
    doGenerate: async () => {
      const current = steps[stepIndex] ?? { text: "Done." };
      stepIndex += 1;

      const hasToolCalls = Boolean(current.toolCalls && current.toolCalls.length > 0);
      return {
        rawCall: { rawPrompt: null, rawSettings: {} },
        finishReason: hasToolCalls ? "tool-calls" : "stop",
        usage: current.usage ?? { promptTokens: 100, completionTokens: 50 },
        text: current.text ?? "",
        toolCalls: current.toolCalls?.map((tc) => ({
          toolCallType: "function" as const,
          toolCallId: tc.toolCallId,
          toolName: tc.toolName,
          args: JSON.stringify(tc.args),
        })),
      };
    },
  });
}

function createMockGitHubClient(
  files: PullRequestFile[],
  contents: Record<string, string>,
) {
  const postedSummaries: string[] = [];
  const postedInline: InlineReviewCommentInput[] = [];

  const client: GitHubPrClient = {
    listChangedFiles: vi.fn(async () => files),
    getFileContent: vi.fn(async (_o, _r, path) => contents[path] ?? null),
    postSummaryComment: vi.fn(async (_o, _r, _pr, body) => {
      postedSummaries.push(body);
      return { githubCommentId: 9000 + postedSummaries.length };
    }),
    postInlineReviewComments: vi.fn(async (_o, _r, _pr, _sha, comments) => {
      postedInline.push(...comments);
      return comments.map((c, idx) => ({
        filePath: c.filePath,
        line: c.line,
        githubCommentId: 5000 + idx,
      }));
    }),
  };

  return { client, postedSummaries, postedInline };
}

describe("runPrReviewAgent", () => {
  it("enforces read_file grounding, diff line validation, style filtering, truncation notice, and emits telemetry", async () => {
    const patch = [
      "@@ -1,2 +1,4 @@",
      " export function queryUser(db: any, id: string) {",
      "+  const sql = `SELECT * FROM users WHERE id = ${id}`;",
      "+  return db.raw(sql);",
      " }",
    ].join("\n");

    const files: PullRequestFile[] = [
      {
        filename: "src/db.ts",
        status: "modified",
        additions: 2,
        deletions: 0,
        changes: 2,
        patch,
      },
      {
        filename: "src/extra.ts",
        status: "modified",
        additions: 1,
        deletions: 0,
        changes: 1,
        patch: "@@ -1,1 +1,2 @@\n+export const y = 2;",
      },
    ];

    const { client, postedSummaries, postedInline } = createMockGitHubClient(files, {
      "src/db.ts": [
        "export function queryUser(db: any, id: string) {",
        "  const sql = `SELECT * FROM users WHERE id = ${id}`;",
        "  return db.raw(sql);",
        "}",
      ].join("\n"),
    });

    const telemetryEvents: ReviewTelemetryEvent[] = [];

    const model = createScriptedModel([
      // Step 1: list files & get diff
      {
        toolCalls: [
          { toolCallId: "c1", toolName: "list_changed_files", args: {} },
          { toolCallId: "c2", toolName: "get_diff", args: { filePath: "src/db.ts" } },
        ],
      },
      // Step 2: attempt inline comment BEFORE read_file -> must be rejected by grounding check
      {
        toolCalls: [
          {
            toolCallId: "c3",
            toolName: "post_inline_comment",
            args: {
              filePath: "src/db.ts",
              line: 2,
              category: "security",
              severity: "high",
              body: "SQL injection risk.",
            },
          },
        ],
      },
      // Step 3: read_file, then attempt invalid line, style comment (disabled), and valid comment
      {
        toolCalls: [
          { toolCallId: "c4", toolName: "read_file", args: { filePath: "src/db.ts" } },
        ],
      },
      {
        toolCalls: [
          // Out-of-diff line 99 -> rejected
          {
            toolCallId: "c5",
            toolName: "post_inline_comment",
            args: {
              filePath: "src/db.ts",
              line: 99,
              category: "bug",
              severity: "medium",
              body: "Invalid line.",
            },
          },
          // Style comment when allowStyleComments=false -> rejected
          {
            toolCallId: "c6",
            toolName: "post_inline_comment",
            args: {
              filePath: "src/db.ts",
              line: 3,
              category: "style",
              severity: "low",
              body: "Prefer single quotes.",
            },
          },
          // Valid security comment -> accepted!
          {
            toolCallId: "c7",
            toolName: "post_inline_comment",
            args: {
              filePath: "src/db.ts",
              line: 2,
              category: "security",
              severity: "high",
              body: "Use parameterized queries to prevent SQL injection.",
            },
          },
        ],
      },
      // Step 5: post_summary
      {
        toolCalls: [
          {
            toolCallId: "c8",
            toolName: "post_summary",
            args: {
              summary: "## Summary\nFound 1 critical SQL injection vulnerability in `src/db.ts`.",
            },
          },
        ],
      },
      { text: "Review complete." },
    ]);

    const result = await runPrReviewAgent({
      reviewId: "rev-001",
      owner: "acme",
      repo: "backend",
      prNumber: 42,
      prTitle: "Add user query helper",
      commitSha: "sha-123",
      githubClient: client,
      settings: { allowStyleComments: false },
      limits: { maxFiles: 1 }, // Forces truncation of src/extra.ts
      model,
      logger: (e) => telemetryEvents.push(e),
    });

    // Only the single valid, grounded, non-style, in-diff comment should be posted.
    expect(postedInline).toHaveLength(1);
    expect(postedInline[0]?.filePath).toBe("src/db.ts");
    expect(postedInline[0]?.line).toBe(2);
    expect(postedInline[0]?.body).toContain("**[SECURITY]**");

    // Summary should be posted once and include the automatic truncation notice.
    expect(postedSummaries).toHaveLength(1);
    expect(result.summary).toContain("Found 1 critical SQL injection vulnerability");
    expect(result.summary).toContain("Large PR Truncated");
    expect(result.summary).toContain("`src/extra.ts`");

    // Telemetry should be structured and accurate.
    expect(telemetryEvents).toHaveLength(1);
    const t = telemetryEvents[0]!;
    expect(t.reviewId).toBe("rev-001");
    expect(t.truncated).toBe(true);
    expect(t.inlineCommentsCount).toBe(1);
    expect(t.tokensUsed).toBeGreaterThan(0);
    expect(t.toolCalls).toContain("read_file");
    expect(t.toolCalls).toContain("post_inline_comment");
    expect(t.toolCalls).toContain("post_summary");
    expect(t.fallbackSummaryUsed).toBe(false);
  });

  it("enforces the max 8 inline comments cap per PR", async () => {
    const addedLines = Array.from({ length: 12 }, (_, i) => `+const v${i + 1} = ${i + 1};`);
    const patch = `@@ -0,0 +1,12 @@\n${addedLines.join("\n")}`;
    const content = Array.from({ length: 12 }, (_, i) => `const v${i + 1} = ${i + 1};`).join("\n");

    const { client, postedInline } = createMockGitHubClient(
      [
        {
          filename: "src/many.ts",
          status: "added",
          additions: 12,
          deletions: 0,
          changes: 12,
          patch,
        },
      ],
      { "src/many.ts": content },
    );

    const model = createScriptedModel([
      {
        toolCalls: [
          { toolCallId: "r1", toolName: "read_file", args: { filePath: "src/many.ts" } },
        ],
      },
      {
        toolCalls: Array.from({ length: 10 }, (_, i) => ({
          toolCallId: `ic-${i + 1}`,
          toolName: "post_inline_comment",
          args: {
            filePath: "src/many.ts",
            line: i + 1,
            category: "bug",
            severity: "medium",
            body: `Issue #${i + 1}`,
          },
        })),
      },
      {
        toolCalls: [
          { toolCallId: "sum", toolName: "post_summary", args: { summary: "Reviewed." } },
        ],
      },
      { text: "Done." },
    ]);

    const result = await runPrReviewAgent({
      reviewId: "rev-cap",
      owner: "acme",
      repo: "backend",
      prNumber: 7,
      commitSha: "sha-cap",
      githubClient: client,
      model,
      logger: () => {},
    });

    expect(postedInline).toHaveLength(8);
    expect(result.inlineComments).toHaveLength(8);
    expect(result.telemetry.inlineCommentsCount).toBe(8);
  });

  it("posts a fallback summary when token budget is exceeded before post_summary", async () => {
    const { client, postedSummaries } = createMockGitHubClient(
      [
        {
          filename: "src/index.ts",
          status: "modified",
          additions: 1,
          deletions: 0,
          changes: 1,
          patch: "@@ -1,1 +1,2 @@\n+export const ok = true;",
        },
      ],
      { "src/index.ts": "export const ok = true;" },
    );

    const model = createScriptedModel([
      {
        toolCalls: [{ toolCallId: "l1", toolName: "list_changed_files", args: {} }],
        usage: { promptTokens: 400, completionTokens: 200 },
      },
      {
        toolCalls: [
          { toolCallId: "r1", toolName: "read_file", args: { filePath: "src/index.ts" } },
        ],
        usage: { promptTokens: 400, completionTokens: 200 },
      },
    ]);

    const result = await runPrReviewAgent({
      reviewId: "rev-budget",
      owner: "acme",
      repo: "backend",
      prNumber: 9,
      commitSha: "sha-budget",
      githubClient: client,
      limits: { maxTokensPerReview: 500, maxSteps: 12 },
      model,
      logger: () => {},
    });

    expect(postedSummaries).toHaveLength(1);
    expect(result.telemetry.budgetExceeded).toBe(true);
    expect(result.telemetry.fallbackSummaryUsed).toBe(true);
    expect(result.telemetry.stepsExecuted).toBe(1);
    expect(result.summary).toContain("token budget");
  });
});
