import { analyticsQuerySchema } from "@reviewpilot/shared";
import type { FastifyInstance } from "fastify";
import { createRequireAuth } from "../middleware/auth.js";
import {
  computeAnalytics,
  type AnalyticsStore,
} from "../services/analytics-service.js";

export interface AnalyticsRouteDeps {
  sessionSecret: string;
  store: AnalyticsStore;
}

export async function registerAnalyticsRoutes(
  app: FastifyInstance,
  deps: AnalyticsRouteDeps,
): Promise<void> {
  const requireAuth = createRequireAuth(deps.sessionSecret);

  app.get(
    "/api/analytics",
    { preHandler: requireAuth },
    async (request, reply) => {
      const parsed = analyticsQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid query parameters",
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        });
      }

      if (
        parsed.data.from &&
        parsed.data.to &&
        Date.parse(parsed.data.from) > Date.parse(parsed.data.to)
      ) {
        return reply.code(400).send({
          error: "Invalid date range: 'from' must be before or equal to 'to'",
        });
      }

      const rawData = await deps.store.getAnalyticsRawData(
        request.user!.userId,
        parsed.data,
      );
      const analytics = computeAnalytics(rawData);
      return reply.code(200).send(analytics);
    },
  );
}
