"use client";

import { useState } from "react";
import { ApiError, triggerManualRerun } from "@/lib/api-client";

interface RerunButtonProps {
  reviewId: string;
  disabled?: boolean;
  onRerunAccepted?: () => void;
}

export function RerunButton({
  reviewId,
  disabled = false,
  onRerunAccepted,
}: RerunButtonProps) {
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  async function handleRerun() {
    setSubmitting(true);
    setStatusMessage(null);
    setIsError(false);

    try {
      const result = await triggerManualRerun(reviewId);
      setStatusMessage(
        result.jobId
          ? `Review re-queued (job ${result.jobId}). Refresh in a moment to see updated results.`
          : "Review re-queued. Refresh in a moment to see updated results.",
      );
      onRerunAccepted?.();
    } catch (error) {
      setIsError(true);
      if (error instanceof ApiError) {
        setStatusMessage(error.message);
      } else {
        setStatusMessage("Failed to queue a re-review. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="rerun-wrap">
      <button
        type="button"
        className="btn btn-primary btn-compact"
        onClick={handleRerun}
        disabled={disabled || submitting}
        aria-busy={submitting}
      >
        {submitting ? "Queueing re-review..." : "Re-run review"}
      </button>

      <div aria-live="polite" aria-atomic="true">
        {statusMessage ? (
          <p
            className={`rerun-status${isError ? " rerun-status-error" : ""}`}
            style={{ margin: 0 }}
          >
            {statusMessage}
          </p>
        ) : null}
      </div>
    </div>
  );
}
