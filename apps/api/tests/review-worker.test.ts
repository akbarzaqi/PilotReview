import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_REPO_SETTINGS,
  type RepoSettingsInput,
} from "@reviewpilot/shared";
import { computeCommentFingerprint } from "../src/agent/deduplicator.js";
import type {
  RunPrReviewInput,
  RunPrReviewResult,
} from "../src/agent/runner.js";
import type { GitHubPrClient } from "../src/github/client.js";
import {
  createPrReviewWorkerHandler,
  sanitizeWorkerError,
} from "../src/queue/review-worker.js";
import type { PrReviewJobPayload } from "../src/queue/types.js";
import type {
  CompleteReviewRunInput,
  ExistingPrComment,
  ReviewPersistenceStore,
} from "../src/services/review-repository.js";

function createSamplePayload(
  overrides: Partial<PrReviewJobPayload> = {},
): PrReviewJobPayload {
  return {
    deliveryId: "del-123",
    installationId: 777,
    githubRepoId: 4242,
    repoFullName: "acme/reviewpilot",
    isPrivate: true,
    prNumber: 19,
    prTitle: "Add payment webhook handler",
    prUrl: "https://github.com/acme/reviewpilot/pull/19",
    commitSha: "abcdef1234567890",
    action: "opened",
    ...overrides,
  };
}

function createMockGitHubClient(): GitHubPrClient {
  return {
    listChangedFiles: vi.fn(async () => []),
    getFileContent: vi.fn(async () => null),
    postSummaryComment: vi.fn(async () => ({ githubCommentId: 9001 })),
    postInlineReviewComments: vi.fn(async () => []),
  };
}

function createMockStore(options?: {
  settings?: RepoSettingsInput;
  existingComments?: ExistingPrComment[];
}) {
  let currentSettings = options?.settings ?? { ...DEFAULT_REPO_SETTINGS };
  const existingComments = options?.existingComments ?? [];
  const completedRuns: CompleteReviewRunInput[] = [];
  const failedRuns: Array<{ reviewId: string; errorMessage: string }> = [];
  let reviewCounter = 0;

  const store: ReviewPersistenceStore = {
    upsertRepository: vi.fn(async () => ({ id: "repo-uuid-1" })),
    getRepoSettings: vi.fn(async () => currentSettings),
    getExistingPrComments: vi.fn(async () => existingComments),
    createReviewRun: vi.fn(async () => {
      reviewCounter += 1;
      return { id: `review-uuid-${reviewCounter}` };
    }),
    completeReviewRun: vi.fn(async (input) => {
      completedRuns.push(input);
    }),
    failReviewRun: vi.fn(async (reviewId, errorMessage) => {
      failedRuns.push({ reviewId, errorMessage });
    }),
  };

  return {
    store,
    completedRuns,
    failedRuns,
    setLiveSettings(next: RepoSettingsInput) {
      currentSettings = next;
    },
  };
}

function createMockAgentResult(
  reviewId: string,
  overrides: Partial<RunPrReviewResult> = {},
): RunPrReviewResult {
  return {
    reviewId,
    summary: "## PilotReview Summary\n\nLooks mostly good with 1 finding.",
    summaryCommentId: 8800,
    inlineComments: [
      {
        filePath: "src/payments.ts",
        line: 24,
        category: "security",
        severity: "high",
        body: "Verify webhook signature with timingSafeEqual before parsing payload.",
        githubCommentId: 5001,
      },
    ],
    telemetry: {
      event: "pr_review_completed",
      reviewId,
      toolCalls: ["list_changed_files", "get_diff", "read_file", "post_inline_comment", "post_summary"],
      durationMs: 1200,
      tokensUsed: 1450,
      truncated: false,
      inlineCommentsCount: 1,
      stepsExecuted: 3,
      budgetExceeded: false,
      fallbackSummaryUsed: false,
    },
    ...overrides,
  };
}

describe("createPrReviewWorkerHandler", () => {
  it("orchestrates upsert, live settings, agent execution, and completion persistence", async () => {
    const customSettings: RepoSettingsInput = {
      focusAreas: ["security", "bug"],
      strictness: "strict",
      allowStyleComments: true,
      customInstructions: "Always check tenant isolation on database queries.",
      ignoredPaths: ["**/*.generated.ts", "vendor/**"],
    };

    const { store, completedRuns, failedRuns } = createMockStore({
      settings: customSettings,
    });
    const githubClient = createMockGitHubClient();
    const createGitHubClient = vi.fn(async () => githubClient);

    const capturedAgentInputs: RunPrReviewInput[] = [];
    const runAgent = vi.fn(async (input: RunPrReviewInput) => {
      capturedAgentInputs.push(input);
      return createMockAgentResult(input.reviewId);
    });

    const handler = createPrReviewWorkerHandler({
      store,
      createGitHubClient,
      runAgent,
    });

    const payload = createSamplePayload();
    await handler(payload);

    expect(store.upsertRepository).toHaveBeenCalledWith({
      githubRepoId: 4242,
      githubInstallationId: 777,
      fullName: "acme/reviewpilot",
      isPrivate: true,
    });

    expect(store.createReviewRun).toHaveBeenCalledWith({
      repoId: "repo-uuid-1",
      prNumber: 19,
      prTitle: payload.prTitle,
      prUrl: payload.prUrl,
      commitSha: payload.commitSha,
    });

    expect(store.getRepoSettings).toHaveBeenCalledWith("repo-uuid-1");
    expect(store.getExistingPrComments).toHaveBeenCalledWith("repo-uuid-1", 19);
    expect(createGitHubClient).toHaveBeenCalledWith(777);

    expect(capturedAgentInputs).toHaveLength(1);
    expect(capturedAgentInputs[0]).toMatchObject({
      reviewId: "review-uuid-1",
      owner: "acme",
      repo: "reviewpilot",
      prNumber: 19,
      commitSha: payload.commitSha,
      settings: customSettings,
      existingCommentHints: [],
    });

    expect(failedRuns).toHaveLength(0);
    expect(completedRuns).toHaveLength(1);
    expect(completedRuns[0]).toMatchObject({
      reviewId: "review-uuid-1",
      githubSummaryCommentId: 8800,
      tokensUsed: 1450,
      truncated: false,
    });
    expect(completedRuns[0]?.comments).toHaveLength(1);
    expect(completedRuns[0]?.comments[0]).toMatchObject({
      repoId: "repo-uuid-1",
      prNumber: 19,
      filePath: "src/payments.ts",
      line: 24,
      category: "security",
      githubCommentId: 5001,
    });
    expect(completedRuns[0]?.comments[0]?.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  it("injects fresh live repo settings on every review run (Task 16)", async () => {
    const initialSettings: RepoSettingsInput = {
      focusAreas: ["security"],
      strictness: "relaxed",
      allowStyleComments: false,
      customInstructions: "Initial instructions",
      ignoredPaths: ["docs/**"],
    };
    const updatedSettings: RepoSettingsInput = {
      focusAreas: ["security", "bug", "performance"],
      strictness: "strict",
      allowStyleComments: true,
      customInstructions: "Updated strictness rules",
      ignoredPaths: ["docs/**", "generated/**"],
    };

    const { store, setLiveSettings } = createMockStore({
      settings: initialSettings,
    });
    const receivedSettings: Array<Partial<RepoSettingsInput> | undefined> = [];

    const runAgent = vi.fn(async (input: RunPrReviewInput) => {
      receivedSettings.push(input.settings);
      return createMockAgentResult(input.reviewId, { inlineComments: [] });
    });

    const handler = createPrReviewWorkerHandler({
      store,
      createGitHubClient: () => createMockGitHubClient(),
      runAgent,
    });

    await handler(createSamplePayload({ commitSha: "1111111aaaaaaa" }));

    // Repo owner updates settings between PR runs.
    setLiveSettings(updatedSettings);

    await handler(
      createSamplePayload({
        action: "synchronize",
        commitSha: "2222222bbbbbbb",
      }),
    );

    expect(receivedSettings).toEqual([initialSettings, updatedSettings]);
    expect(store.getRepoSettings).toHaveBeenCalledTimes(2);
  });

  it("passes existing comment hints on synchronize and filters duplicate comments before persisting (Task 8)", async () => {
    const priorCommentBody =
      "Verify webhook signature with timingSafeEqual before parsing payload.";
    const priorFingerprint = computeCommentFingerprint({
      filePath: "src/payments.ts",
      line: 22,
      category: "security",
      body: priorCommentBody,
    });

    const existingComments: ExistingPrComment[] = [
      {
        id: "comment-old-1",
        filePath: "src/payments.ts",
        line: 22,
        category: "security",
        body: priorCommentBody,
        fingerprint: priorFingerprint,
      },
    ];

    const { store, completedRuns } = createMockStore({ existingComments });
    let capturedHints: string[] | undefined;

    const runAgent = vi.fn(async (input: RunPrReviewInput) => {
      capturedHints = input.existingCommentHints;
      return createMockAgentResult(input.reviewId, {
        inlineComments: [
          // Duplicate of existing comment (shifted by 2 lines in same bucket, different casing)
          {
            filePath: "src/payments.ts",
            line: 24,
            category: "security",
            severity: "high",
            body: "**[SECURITY]** verify webhook signature with timingSafeEqual before parsing payload.",
            githubCommentId: 5001,
          },
          // Brand new issue that should be persisted
          {
            filePath: "src/payments.ts",
            line: 88,
            category: "bug",
            severity: "medium",
            body: "Amount conversion loses precision for floating point inputs.",
            githubCommentId: 5002,
          },
        ],
      });
    });

    const handler = createPrReviewWorkerHandler({
      store,
      createGitHubClient: () => createMockGitHubClient(),
      runAgent,
    });

    await handler(createSamplePayload({ action: "synchronize" }));

    expect(capturedHints).toEqual([
      "[security] src/payments.ts:22 — Verify webhook signature with timingSafeEqual before parsing payload.",
    ]);

    expect(completedRuns).toHaveLength(1);
    expect(completedRuns[0]?.comments).toHaveLength(1);
    expect(completedRuns[0]?.comments[0]).toMatchObject({
      filePath: "src/payments.ts",
      line: 88,
      category: "bug",
      githubCommentId: 5002,
    });
  });

  it("records sanitized error via failReviewRun and rethrows for pg-boss retry", async () => {
    const { store, completedRuns, failedRuns } = createMockStore();

    const secretError = new Error(
      "Upstream 401 with Bearer eyJhbGciOiJIUzI1NiJ9.secret and ghs_1234567890abcdef and sk-proj-secretkey12345",
    );

    const runAgent = vi.fn(async () => {
      throw secretError;
    });

    const handler = createPrReviewWorkerHandler({
      store,
      createGitHubClient: () => createMockGitHubClient(),
      runAgent,
    });

    await expect(handler(createSamplePayload())).rejects.toThrow(secretError);

    expect(completedRuns).toHaveLength(0);
    expect(failedRuns).toHaveLength(1);
    expect(failedRuns[0]?.reviewId).toBe("review-uuid-1");
    expect(failedRuns[0]?.errorMessage).not.toContain("eyJhbGci");
    expect(failedRuns[0]?.errorMessage).not.toContain("ghs_1234567890abcdef");
    expect(failedRuns[0]?.errorMessage).not.toContain("sk-proj-secretkey12345");
    expect(failedRuns[0]?.errorMessage).toContain("[REDACTED]");
  });

  it("rejects malformed repoFullName before writing to the store", async () => {
    const { store } = createMockStore();
    const handler = createPrReviewWorkerHandler({
      store,
      createGitHubClient: () => createMockGitHubClient(),
      runAgent: vi.fn(),
    });

    await expect(
      handler(createSamplePayload({ repoFullName: "invalid-repo-name" })),
    ).rejects.toThrow(/Invalid repository fullName/);

    expect(store.upsertRepository).not.toHaveBeenCalled();
    expect(store.createReviewRun).not.toHaveBeenCalled();
  });
});

describe("sanitizeWorkerError", () => {
  it("bounds length and handles non-Error values", () => {
    const longMsg = "x".repeat(800);
    expect(sanitizeWorkerError(new Error(longMsg)).length).toBe(500);
    expect(sanitizeWorkerError(null)).toBe("Unexpected error during PR review");
  });
});
