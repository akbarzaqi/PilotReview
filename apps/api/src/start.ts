import {
  and,
  createDb,
  eq,
  repositories,
  reviews,
  sql,
} from "@reviewpilot/db";
import { DEFAULT_AGENT_LIMITS } from "@reviewpilot/shared";
import { z } from "zod";
import {
  buildServer,
  createDrizzleAnalyticsStore,
  createDrizzleDashboardStore,
  createDrizzleReviewStore,
  createGitHubAppPrClient,
  createPrReviewWorkerHandler,
  createReviewQueue,
  listUserInstalledRepositories,
} from "./index.js";
import { checkDailyRepoQuota } from "./lib/rate-limit.js";

const positiveIntFromEnv = (fallback: number) =>
  z.coerce.number().int().positive().default(fallback);

const apiEnvSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  GITHUB_WEBHOOK_SECRET: z.string().min(1, "GITHUB_WEBHOOK_SECRET is required"),
  GITHUB_APP_ID: z.string().min(1, "GITHUB_APP_ID is required"),
  GITHUB_PRIVATE_KEY: z.string().min(1, "GITHUB_PRIVATE_KEY is required"),
  GITHUB_CLIENT_ID: z.string().min(1, "GITHUB_CLIENT_ID is required"),
  GITHUB_CLIENT_SECRET: z.string().min(1, "GITHUB_CLIENT_SECRET is required"),
  AUTH_SECRET: z.string().min(16, "AUTH_SECRET must be at least 16 characters"),
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  API_BASE_URL: z.string().url().default("http://localhost:4000"),
  OPENAI_MODEL: z.string().min(1).default("gpt-4o-mini"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  AGENT_MAX_STEPS: positiveIntFromEnv(DEFAULT_AGENT_LIMITS.maxSteps),
  AGENT_MAX_TOKENS_PER_REVIEW: positiveIntFromEnv(
    DEFAULT_AGENT_LIMITS.maxTokensPerReview,
  ),
  AGENT_MAX_COMMENTS_PER_PR: positiveIntFromEnv(
    DEFAULT_AGENT_LIMITS.maxCommentsPerPr,
  ),
  DAILY_REVIEW_LIMIT_PER_REPO: positiveIntFromEnv(
    DEFAULT_AGENT_LIMITS.dailyReviewLimitPerRepo,
  ),
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;

/**
 * Validates runtime environment variables without leaking secret values in errors.
 */
export function loadApiEnv(
  rawEnv: NodeJS.ProcessEnv = process.env,
): ApiEnv {
  const parsed = apiEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const missingOrInvalid = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid API configuration: ${missingOrInvalid}`);
  }

  return {
    ...parsed.data,
    GITHUB_PRIVATE_KEY: parsed.data.GITHUB_PRIVATE_KEY.replace(/\\n/g, "\n"),
  };
}

/**
 * Starts the PilotReview API server and embedded pg-boss review worker.
 */
export async function startApiServer(
  rawEnv: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const env = loadApiEnv(rawEnv);
  const { db, pool } = createDb(env.DATABASE_URL);
  const reviewStore = createDrizzleReviewStore(db);
  const dashboardStore = createDrizzleDashboardStore(db);
  const queue = createReviewQueue(env.DATABASE_URL);

  await queue.start();

  const workerHandler = createPrReviewWorkerHandler({
    store: reviewStore,
    createGitHubClient: (installationId) =>
      createGitHubAppPrClient({
        appId: env.GITHUB_APP_ID,
        privateKey: env.GITHUB_PRIVATE_KEY,
        installationId,
      }),
    modelName: env.OPENAI_MODEL,
    limits: {
      maxSteps: env.AGENT_MAX_STEPS,
      maxTokensPerReview: env.AGENT_MAX_TOKENS_PER_REVIEW,
      maxCommentsPerPr: env.AGENT_MAX_COMMENTS_PER_PR,
    },
  });

  await queue.registerWorker(async (payload) => {
    await workerHandler(payload);
  });

  const apiBaseUrl = env.API_BASE_URL.replace(/\/+$/, "");
  const webAppUrl = env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");

  const app = await buildServer({
    logger: true,
    corsOrigin: webAppUrl,
    webhook: {
      webhookSecret: env.GITHUB_WEBHOOK_SECRET,
      enqueuePrReview: (payload) => queue.enqueuePrReview(payload),
      checkQuota: (githubRepoId) =>
        checkDailyRepoQuota({
          repoId: githubRepoId,
          dailyLimit: env.DAILY_REVIEW_LIMIT_PER_REPO,
          countReviewsToday: async (repoId, since) => {
            const rows = await db
              .select({ count: sql<number>`count(*)::int` })
              .from(reviews)
              .innerJoin(repositories, eq(reviews.repoId, repositories.id))
              .where(
                and(
                  eq(repositories.githubRepoId, Number(repoId)),
                  sql`${reviews.createdAt} >= ${since.toISOString()}::timestamptz`,
                ),
              );
            return rows[0]?.count ?? 0;
          },
        }),
    },
    auth: {
      githubClientId: env.GITHUB_CLIENT_ID,
      githubClientSecret: env.GITHUB_CLIENT_SECRET,
      githubCallbackUrl: `${apiBaseUrl}/api/auth/github/callback`,
      webAppUrl,
      sessionSecret: env.AUTH_SECRET,
      isProduction: env.NODE_ENV === "production",
      store: dashboardStore,
    },
    reviews: {
      sessionSecret: env.AUTH_SECRET,
      store: dashboardStore,
      enqueuePrReview: (payload) => queue.enqueuePrReview(payload),
    },
    repositories: {
      sessionSecret: env.AUTH_SECRET,
      store: dashboardStore,
      syncUserRepositories: async (githubUserId) => {
        const repos = await listUserInstalledRepositories({
          appId: env.GITHUB_APP_ID,
          privateKey: env.GITHUB_PRIVATE_KEY,
          githubUserId,
        });
        return repos.map((repo) => ({
          ...repo,
          ownerGithubUserId: githubUserId,
        }));
      },
    },
    settings: {
      sessionSecret: env.AUTH_SECRET,
      store: dashboardStore,
    },
    analytics: {
      sessionSecret: env.AUTH_SECRET,
      store: createDrizzleAnalyticsStore(db),
    },
  });

  let shuttingDown = false;
  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    app.log.info({ signal }, "Gracefully shutting down PilotReview API");

    try {
      await app.close();
    } catch (err) {
      app.log.error({ err }, "Error closing Fastify server");
    }

    try {
      await queue.stop();
    } catch (err) {
      app.log.error({ err }, "Error stopping pg-boss queue");
    }

    try {
      await pool.end();
    } catch (err) {
      app.log.error({ err }, "Error closing PostgreSQL pool");
    }

    process.exit(0);
  };

  process.once("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  await app.listen({ host: "0.0.0.0", port: env.API_PORT });
}

startApiServer().catch((err) => {
  console.error("Failed to start PilotReview API:", err);
  process.exit(1);
});
