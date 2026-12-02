"use client";

import type { CommentCategory, CommentDetailDto } from "@reviewpilot/shared";

interface CommentListProps {
  comments: CommentDetailDto[];
  prUrl: string;
}

const CATEGORY_LABELS: Record<CommentCategory, string> = {
  security: "Security",
  bug: "Bug",
  performance: "Performance",
  readability: "Readability",
  style: "Style",
};

function sortComments(comments: CommentDetailDto[]): CommentDetailDto[] {
  return [...comments].sort((a, b) => {
    const pathCmp = a.filePath.localeCompare(b.filePath);
    if (pathCmp !== 0) {
      return pathCmp;
    }
    return a.line - b.line;
  });
}

export function CommentList({ comments, prUrl }: CommentListProps) {
  const ordered = sortComments(comments);

  return (
    <section aria-labelledby="inline-comments-heading">
      <div className="comments-section-header">
        <h2 id="inline-comments-heading" className="comments-section-title">
          Inline Comments ({ordered.length})
        </h2>
      </div>

      {ordered.length === 0 ? (
        <div className="state-panel">
          <h3 className="state-panel-title">No inline comments posted</h3>
          <p className="state-panel-body">
            PilotReview did not post any line-level findings for this pull
            request run.
          </p>
        </div>
      ) : (
        <ol className="comment-list">
          {ordered.map((comment) => {
            const fb = comment.feedback;
            const hasPositive = fb?.reaction === "thumbs_up";
            const hasNegative = fb?.reaction === "thumbs_down";
            const hasResolved = fb?.resolved === true;
            const hasLineChanged = fb?.lineChangedAfter === true;
            const hasAnyFeedback =
              hasPositive || hasNegative || hasResolved || hasLineChanged;

            const commentUrl =
              comment.githubCommentId && prUrl
                ? `${prUrl}#discussion_r${comment.githubCommentId}`
                : null;

            return (
              <li key={comment.id} className="comment-card">
                <div className="comment-card-header">
                  <span className="comment-location">
                    {comment.filePath}
                    <span className="comment-line">:{comment.line}</span>
                  </span>
                  <span className={`cat-badge cat-${comment.category}`}>
                    {CATEGORY_LABELS[comment.category]}
                  </span>
                </div>

                <div className="comment-card-body">{comment.body}</div>

                <div className="comment-card-footer">
                  <div className="feedback-chips" aria-label="Comment feedback">
                    {hasPositive ? (
                      <span className="feedback-chip feedback-chip-positive">
                        <span aria-hidden="true">👍</span> Helpful
                      </span>
                    ) : null}
                    {hasNegative ? (
                      <span className="feedback-chip feedback-chip-negative">
                        <span aria-hidden="true">👎</span> Not helpful
                      </span>
                    ) : null}
                    {hasResolved ? (
                      <span className="feedback-chip feedback-chip-resolved">
                        Resolved
                      </span>
                    ) : null}
                    {hasLineChanged ? (
                      <span className="feedback-chip feedback-chip-positive">
                        Line changed
                      </span>
                    ) : null}
                    {!hasAnyFeedback ? (
                      <span className="feedback-chip">No feedback yet</span>
                    ) : null}
                  </div>

                  {commentUrl ? (
                    <a
                      href={commentUrl}
                      className="comment-gh-link"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      View on GitHub
                    </a>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
