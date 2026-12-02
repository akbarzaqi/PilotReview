import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { verifyGitHubWebhookSignature } from "../lib/github-signature.js";
import type { DailyRepoQuotaResult } from "../lib/rate-limit.js";
import {
  prReviewActionSchema,
  type PrReviewJobPayload,
} from "../queue/types.js";

const DEFAULT_WEBHOOK_BODY_LIMIT = 1_048_576; // 1 MiB
const SUPPORTED_PR_ACTIONS = new Set<string>(prReviewActionSchema.options);

const githubPullRequestWebhookSchema = z.object({
  action: prReviewActionSchema,
  installation: z.object({
    id: z.number().int().positive(),
  }),
  repository: z.object({
    id: z.number().int().positive(),
    full_name: z.string().min(1),
    private: z.boolean().default(false),
  }),
  pull_request: z.object({
    number: z.number().int().positive(),
    title: z.string().default(""),
    html_url: z.string().url(),
    head: z.object({
      sha: z.string().min(7).max(64),
    }),
  }),
});

export interface WebhookRouteDeps {
  webhookSecret: string;
  enqueuePrReview: (payload: PrReviewJobPayload) => Promise<string | null>;
  checkQuota?: (githubRepoId: number) => Promise<DailyRepoQuotaResult>;
  bodyLimit?: number;
}

function getHeaderValue(
  header: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(header)) {
    return header[0];
  }
  return header;
}

/**
 * Registers the GitHub webhook route inside an encapsulated Fastify plugin so
 * the raw-buffer JSON content-type parser is scoped strictly to this route.
 */
export async function registerWebhookRoutes(
  app: FastifyInstance,
  deps: WebhookRouteDeps,
): Promise<void> {
  const bodyLimit = deps.bodyLimit ?? DEFAULT_WEBHOOK_BODY_LIMIT;

  await app.register(async function webhookPlugin(scoped) {
    scoped.addContentTypeParser(
      "application/json",
      { parseAs: "buffer", bodyLimit },
      (_request, body, done) => {
        done(null, body);
      },
    );

    scoped.post(
      "/webhooks/github",
      { bodyLimit },
      async (request, reply) => {
        const rawBody = Buffer.isBuffer(request.body)
          ? request.body
          : typeof request.body === "string"
            ? Buffer.from(request.body, "utf8")
            : Buffer.alloc(0);

        const signature = getHeaderValue(
          request.headers["x-hub-signature-256"],
        );
        const event = getHeaderValue(request.headers["x-github-event"]);
        const deliveryId = getHeaderValue(request.headers["x-github-delivery"]);

        if (
          !verifyGitHubWebhookSignature(rawBody, signature, deps.webhookSecret)
        ) {
          request.log.warn(
            { deliveryId, event },
            "Rejected GitHub webhook with invalid signature",
          );
          return reply.code(401).send({ error: "Invalid webhook signature" });
        }

        if (event !== "pull_request") {
          return reply.code(200).send({ status: "ignored" });
        }

        let parsedBody: unknown;
        try {
          parsedBody = JSON.parse(rawBody.toString("utf8"));
        } catch {
          request.log.warn(
            { deliveryId, event },
            "Rejected GitHub webhook with malformed JSON",
          );
          return reply.code(400).send({ error: "Invalid webhook payload" });
        }

        if (
          parsedBody !== null &&
          typeof parsedBody === "object" &&
          "action" in parsedBody &&
          typeof (parsedBody as { action: unknown }).action === "string" &&
          !SUPPORTED_PR_ACTIONS.has((parsedBody as { action: string }).action)
        ) {
          return reply.code(200).send({ status: "ignored" });
        }

        const parsed = githubPullRequestWebhookSchema.safeParse(parsedBody);
        if (!parsed.success) {
          request.log.warn(
            {
              deliveryId,
              event,
              issues: parsed.error.issues.map((issue) => issue.path.join(".")),
            },
            "Rejected GitHub webhook with invalid schema",
          );
          return reply.code(400).send({ error: "Invalid webhook payload" });
        }

        const { action, installation, repository, pull_request } = parsed.data;

        if (deps.checkQuota) {
          const quota = await deps.checkQuota(repository.id);
          if (!quota.allowed) {
            request.log.info(
              {
                deliveryId,
                githubRepoId: repository.id,
                used: quota.used,
                limit: quota.limit,
              },
              "Skipped PR review due to daily repository quota",
            );
            return reply.code(200).send({
              status: "skipped",
              reason: "daily_limit_exceeded",
            });
          }
        }

        const jobPayload: PrReviewJobPayload = {
          deliveryId: deliveryId ?? randomUUID(),
          installationId: installation.id,
          githubRepoId: repository.id,
          repoFullName: repository.full_name,
          isPrivate: repository.private,
          prNumber: pull_request.number,
          prTitle: pull_request.title,
          prUrl: pull_request.html_url,
          commitSha: pull_request.head.sha,
          action,
        };

        const jobId = await deps.enqueuePrReview(jobPayload);
        return reply.code(202).send({ status: "accepted", jobId });
      },
    );
  });
}
