import { describe, expect, it, vi } from "vitest";
import {
  createFeedbackSyncHandler,
  FEEDBACK_SYNC_QUEUE,
} from "../src/queue/feedback-sync-worker.js";
import {
  detectChangedLinesFeedback,
  handleReviewThreadEvent,
  summarizeGitHubReactions,
  type ActivePrComment,
  type FeedbackStore,
} from "../src/services/feedback-tracker.js";

describe("handleReviewThreadEvent", () => {
  it("marks all deduplicated thread comments as resolved on resolved action", async () => {
    const markThreadResolved = vi
      .fn<FeedbackStore["markThreadResolved"]>()
      .mockResolvedValue(2);

    const result = await handleReviewThreadEvent(
      {
        action: "resolved",
        thread: {
          comments: [{ id: 101 }, { id: 102 }, { id: 101 }],
        },
      },
      { markThreadResolved },
    );

    expect(result).toEqual({
      handled: true,
      resolved: true,
      commentIds: [101, 102],
      updatedCount: 2,
    });
    expect(markThreadResolved).toHaveBeenCalledOnce();
    expect(markThreadResolved).toHaveBeenCalledWith([101, 102], true);
  });

  it("marks thread comments as unresolved on unresolved action", async () => {
    const markThreadResolved = vi
      .fn<FeedbackStore["markThreadResolved"]>()
      .mockResolvedValue(1);

    const result = await handleReviewThreadEvent(
      {
        action: "unresolved",
        thread: {
          comments: [{ id: 555 }],
        },
      },
      { markThreadResolved },
    );

    expect(result).toEqual({
      handled: true,
      resolved: false,
      commentIds: [555],
      updatedCount: 1,
    });
    expect(markThreadResolved).toHaveBeenCalledWith([555], false);
  });

  it("ignores invalid or unsupported thread webhook payloads without calling store", async () => {
    const markThreadResolved = vi.fn<FeedbackStore["markThreadResolved"]>();

    const result = await handleReviewThreadEvent(
      {
        action: "edited",
        thread: { comments: [{ id: 101 }] },
      },
      { markThreadResolved },
    );

    expect(result).toEqual({
      handled: false,
      commentIds: [],
      updatedCount: 0,
    });
    expect(markThreadResolved).not.toHaveBeenCalled();
  });

  it("handles empty thread comments without issuing a DB write", async () => {
    const markThreadResolved = vi.fn<FeedbackStore["markThreadResolved"]>();

    const result = await handleReviewThreadEvent(
      {
        action: "resolved",
        thread: { comments: [] },
      },
      { markThreadResolved },
    );

    expect(result).toEqual({
      handled: true,
      resolved: true,
      commentIds: [],
      updatedCount: 0,
    });
    expect(markThreadResolved).not.toHaveBeenCalled();
  });
});

describe("detectChangedLinesFeedback", () => {
  const samplePatch = [
    "@@ -8,4 +10,3 @@",
    " const a = 1;",
    "+const b = 2;",
    " const c = 3;",
  ].join("\n");
  // Valid right-side lines in samplePatch are 10, 11, 12.

  it("matches comments on exact line and within ±2 line tolerance", async () => {
    const markLineChangedAfter = vi
      .fn<FeedbackStore["markLineChangedAfter"]>()
      .mockResolvedValue(4);

    const result = await detectChangedLinesFeedback(
      [
        { id: "c-exact", filePath: "src/app.ts", line: 11 },
        { id: "c-minus-2", filePath: "src/app.ts", line: 8 }, // 8 + 2 = 10
        { id: "c-plus-2", filePath: "src/app.ts", line: 14 }, // 14 - 2 = 12
        { id: "c-too-far-low", filePath: "src/app.ts", line: 7 }, // 7 + 2 = 9 (outside)
        { id: "c-too-far-high", filePath: "src/app.ts", line: 15 }, // 15 - 2 = 13 (outside)
        { id: "c-other-file", filePath: "src/other.ts", line: 11 },
        {
          id: "c-already-marked",
          filePath: "src/app.ts",
          line: 11,
          lineChangedAfter: true,
        },
        { id: "c-renamed", filePath: "src/old-name.ts", line: 12 },
      ],
      [
        { filename: "src/app.ts", patch: samplePatch },
        {
          filename: "src/new-name.ts",
          previousFilename: "src/old-name.ts",
          patch: samplePatch,
        },
        { filename: "src/binary.png" },
      ],
      { markLineChangedAfter },
    );

    expect(result.matchedCommentIds).toEqual([
      "c-exact",
      "c-minus-2",
      "c-plus-2",
      "c-renamed",
    ]);
    expect(result.updatedCount).toBe(4);
    expect(markLineChangedAfter).toHaveBeenCalledOnce();
    expect(markLineChangedAfter).toHaveBeenCalledWith([
      "c-exact",
      "c-minus-2",
      "c-plus-2",
      "c-renamed",
    ]);
  });

  it("does not call store when no comments match changed lines", async () => {
    const markLineChangedAfter = vi.fn<FeedbackStore["markLineChangedAfter"]>();

    const result = await detectChangedLinesFeedback(
      [{ id: "c-far", filePath: "src/app.ts", line: 99 }],
      [{ filename: "src/app.ts", patch: samplePatch }],
      { markLineChangedAfter },
    );

    expect(result).toEqual({ matchedCommentIds: [], updatedCount: 0 });
    expect(markLineChangedAfter).not.toHaveBeenCalled();
  });
});

describe("summarizeGitHubReactions", () => {
  it("returns thumbs_up when +1 outnumbers -1", () => {
    expect(
      summarizeGitHubReactions([
        { content: "+1" },
        { content: "+1" },
        { content: "-1" },
        { content: "heart" },
      ]),
    ).toBe("thumbs_up");
  });

  it("returns thumbs_down when -1 outnumbers +1", () => {
    expect(
      summarizeGitHubReactions([{ content: "-1" }, { content: "rocket" }]),
    ).toBe("thumbs_down");
  });

  it("returns none when tied, empty, or only non-thumb reactions", () => {
    expect(summarizeGitHubReactions([])).toBe("none");
    expect(
      summarizeGitHubReactions([{ content: "+1" }, { content: "-1" }]),
    ).toBe("none");
    expect(
      summarizeGitHubReactions([{ content: "heart" }, { content: "hooray" }]),
    ).toBe("none");
  });
});

describe("createFeedbackSyncHandler", () => {
  const sampleComments: ActivePrComment[] = [
    {
      id: "comment-1",
      githubCommentId: 1001,
      prNumber: 12,
      repoFullName: "acme/app",
      githubInstallationId: 500,
      currentReaction: "none",
    },
    {
      id: "comment-2",
      githubCommentId: 1002,
      prNumber: 12,
      repoFullName: "acme/app",
      githubInstallationId: 500,
      currentReaction: "none",
    },
    {
      id: "comment-3",
      githubCommentId: 1003,
      prNumber: 15,
      repoFullName: "acme/api",
      githubInstallationId: 501,
      currentReaction: "thumbs_up",
    },
  ];

  it("isolates per-comment errors (404/rate-limit) and updates remaining comments", async () => {
    expect(FEEDBACK_SYNC_QUEUE).toBe("feedback-sync");

    const listActivePrComments = vi
      .fn<FeedbackStore["listActivePrComments"]>()
      .mockResolvedValue(sampleComments);
    const updateReaction = vi
      .fn<FeedbackStore["updateReaction"]>()
      .mockResolvedValue(undefined);
    const logger = vi.fn();

    const fetchCommentReactions = vi.fn(
      async ({ githubCommentId }: { githubCommentId: number }) => {
        if (githubCommentId === 1001) {
          return [{ content: "+1" }];
        }
        if (githubCommentId === 1002) {
          const err = new Error("Not Found (404)");
          throw err;
        }
        // comment-3 already has thumbs_up -> unchanged, should skip DB write
        return [{ content: "+1" }];
      },
    );

    const handler = createFeedbackSyncHandler({
      store: { listActivePrComments, updateReaction },
      fetchCommentReactions,
      windowDays: 14,
      batchLimit: 50,
      logger,
    });

    const summary = await handler();

    expect(summary).toEqual({
      processed: 3,
      updated: 1,
      unchanged: 1,
      failed: 1,
    });
    expect(listActivePrComments).toHaveBeenCalledWith(14, 50);
    expect(updateReaction).toHaveBeenCalledOnce();
    expect(updateReaction).toHaveBeenCalledWith(1001, "thumbs_up");
    expect(logger).toHaveBeenCalledOnce();
    expect(logger).toHaveBeenCalledWith(
      expect.objectContaining({
        level: "warn",
        event: "feedback_sync_comment_failed",
        commentId: "comment-2",
        githubCommentId: 1002,
      }),
    );
  });
});
