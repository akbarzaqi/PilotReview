import { randomUUID } from "node:crypto";
import { z } from "zod";

export const prReviewActionSchema = z.enum([
  "opened",
  "synchronize",
  "reopened",
]);
export type PrReviewAction = z.infer<typeof prReviewActionSchema>;

export const prReviewJobPayloadSchema = z.object({
  deliveryId: z.string().min(1),
  installationId: z.number().int().positive(),
  githubRepoId: z.number().int().positive(),
  repoFullName: z.string().min(1),
  isPrivate: z.boolean(),
  prNumber: z.number().int().positive(),
  prTitle: z.string(),
  prUrl: z.string().url(),
  commitSha: z.string().min(7).max(64),
  action: prReviewActionSchema,
  forceRerun: z.boolean().optional(),
});

export type PrReviewJobPayload = z.infer<typeof prReviewJobPayloadSchema>;

/**
 * Builds the pg-boss deduplication key for a PR review job.
 * When `forceRerun` is true, appends a unique suffix so manual re-reviews
 * bypass commit-level deduplication.
 */
export function buildReviewJobSingletonKey(
  payload: Pick<
    PrReviewJobPayload,
    "githubRepoId" | "prNumber" | "commitSha" | "forceRerun"
  >,
): string {
  const baseKey = `pr-review:${payload.githubRepoId}:${payload.prNumber}:${payload.commitSha}`;
  if (payload.forceRerun) {
    return `${baseKey}:rerun:${randomUUID()}`;
  }
  return baseKey;
}
