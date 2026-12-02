import { randomUUID } from "node:crypto";
import {
  reviewListQuerySchema,
  type RerunReviewResponse,
} from "@reviewpilot/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  assertRepoAccess,
  createRequireAuth,
  ForbiddenError,
} from "../middleware/auth.js";
import type { PrReviewJobPayload } from "../queue/types.js";
import type { ReviewsApiStore } from "../services/dashboard-store.js";

const reviewIdParamSchema = z.object({
  id: z.string().uuid(),
});

export interface ReviewRouteDeps {
  sessionSecret: string;
  store: ReviewsApiStore;
  enqueuePrReview: (payload: PrReviewJobPayload) => Promise<string | null>;
}

export async function registerReviewRoutes(
  app: FastifyInstance,
  deps: ReviewRouteDeps,
): Promise<void> {
  const requireAuth = createRequireAuth(deps.sessionSecret);

  app.get(
    "/api/reviews",
    { preHandler: requireAuth },
    async (request, reply) => {
      const parsed = reviewListQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid query parameters",
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        });
      }

      const result = await deps.store.listReviews(
        request.user!.userId,
        parsed.data,
      );
      return reply.code(200).send(result);
    },
  );

  app.get(
    "/api/reviews/:id",
    { preHandler: requireAuth },
    async (request, reply) => {
      const params = reviewIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "Invalid review ID" });
      }

      const record = await deps.store.getReviewWithOwnership(params.data.id);
      if (!record) {
        return reply.code(404).send({ error: "Review not found" });
      }

      try {
        assertRepoAccess(record.ownerUserId, request.user!.userId);
      } catch (error) {
        if (error instanceof ForbiddenError) {
          return reply.code(403).send({ error: "Forbidden" });
        }
        throw error;
      }

      return reply.code(200).send(record.review);
    },
  );

  app.post(
    "/api/reviews/:id/rerun",
    { preHandler: requireAuth },
    async (request, reply) => {
      const params = reviewIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "Invalid review ID" });
      }

      const record = await deps.store.getReviewForRerun(params.data.id);
      if (!record) {
        return reply.code(404).send({ error: "Review not found" });
      }

      try {
        assertRepoAccess(record.ownerUserId, request.user!.userId);
      } catch (error) {
        if (error instanceof ForbiddenError) {
          return reply.code(403).send({ error: "Forbidden" });
        }
        throw error;
      }

      const jobPayload: PrReviewJobPayload = {
        deliveryId: randomUUID(),
        installationId: record.githubInstallationId,
        githubRepoId: record.githubRepoId,
        repoFullName: record.repoFullName,
        isPrivate: record.isPrivate,
        prNumber: record.prNumber,
        prTitle: record.prTitle,
        prUrl: record.prUrl,
        commitSha: record.commitSha,
        action: "synchronize",
        forceRerun: true,
      };

      const jobId = await deps.enqueuePrReview(jobPayload);
      const response: RerunReviewResponse = {
        status: "accepted",
        jobId,
        reviewId: record.id,
      };

      return reply.code(202).send(response);
    },
  );
}
