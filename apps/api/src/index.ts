import Fastify, { type FastifyInstance } from "fastify";
import {
  registerAnalyticsRoutes,
  type AnalyticsRouteDeps,
} from "./routes/analytics.js";
import { registerAuthRoutes, type AuthRouteDeps } from "./routes/auth.js";
import {
  registerRepositoryRoutes,
  type RepositoryRouteDeps,
} from "./routes/repositories.js";
import {
  registerReviewRoutes,
  type ReviewRouteDeps,
} from "./routes/reviews.js";
import {
  registerSettingsRoutes,
  type SettingsRouteDeps,
} from "./routes/settings.js";
import {
  registerWebhookRoutes,
  type WebhookRouteDeps,
} from "./routes/webhook.js";

export interface BuildServerOptions {
  logger?: boolean;
  corsOrigin?: string;
  webhook?: WebhookRouteDeps;
  auth?: AuthRouteDeps;
  reviews?: ReviewRouteDeps;
  repositories?: RepositoryRouteDeps;
  settings?: SettingsRouteDeps;
  analytics?: AnalyticsRouteDeps;
}

export async function buildServer(
  options: BuildServerOptions = {},
): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? true });

  if (options.corsOrigin) {
    const allowedOrigin = options.corsOrigin;
    app.addHook("onRequest", async (request, reply) => {
      const origin = request.headers.origin;
      if (origin && origin === allowedOrigin) {
        reply.header("Access-Control-Allow-Origin", allowedOrigin);
        reply.header("Access-Control-Allow-Credentials", "true");
        reply.header(
          "Access-Control-Allow-Methods",
          "GET,POST,PUT,DELETE,OPTIONS",
        );
        reply.header("Access-Control-Allow-Headers", "Content-Type,Authorization");
        reply.header("Vary", "Origin");
      }
      if (request.method === "OPTIONS") {
        return reply.code(204).send();
      }
    });
  }

  app.get("/health", async () => {
    return { status: "ok", service: "pilotreview-api" };
  });

  if (options.webhook) {
    await registerWebhookRoutes(app, options.webhook);
  }
  if (options.auth) {
    await registerAuthRoutes(app, options.auth);
  }
  if (options.reviews) {
    await registerReviewRoutes(app, options.reviews);
  }
  if (options.repositories) {
    await registerRepositoryRoutes(app, options.repositories);
  }
  if (options.settings) {
    await registerSettingsRoutes(app, options.settings);
  }
  if (options.analytics) {
    await registerAnalyticsRoutes(app, options.analytics);
  }

  return app;
}

export { registerWebhookRoutes, type WebhookRouteDeps } from "./routes/webhook.js";
export { registerAuthRoutes, type AuthRouteDeps } from "./routes/auth.js";
export { registerReviewRoutes, type ReviewRouteDeps } from "./routes/reviews.js";
export {
  handleInstallationEvent,
  registerRepositoryRoutes,
  type RepositoryRouteDeps,
} from "./routes/repositories.js";
export { registerSettingsRoutes, type SettingsRouteDeps } from "./routes/settings.js";
export { registerAnalyticsRoutes, type AnalyticsRouteDeps } from "./routes/analytics.js";
export { createDrizzleAnalyticsStore } from "./services/analytics-service.js";
export { createDrizzleFeedbackStore, handleReviewThreadEvent } from "./services/feedback-tracker.js";
export { createReviewQueue, PR_REVIEW_QUEUE, type ReviewQueue } from "./queue/boss.js";
export { createPrReviewWorkerHandler } from "./queue/review-worker.js";
export {
  buildReviewJobSingletonKey,
  prReviewJobPayloadSchema,
  type PrReviewJobPayload,
} from "./queue/types.js";
export { createDrizzleReviewStore } from "./services/review-repository.js";
export { createDrizzleDashboardStore } from "./services/dashboard-store.js";
export {
  createGitHubAppPrClient,
  listUserInstalledRepositories,
  type GitHubPrClient,
} from "./github/client.js";
export { runPrReviewAgent } from "./agent/runner.js";
