import {
  DEFAULT_REPO_SETTINGS,
  repoSettingsSchema,
  type RepoSettingsResponse,
} from "@reviewpilot/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  assertRepoAccess,
  createRequireAuth,
  ForbiddenError,
} from "../middleware/auth.js";
import type { SettingsApiStore } from "../services/dashboard-store.js";

const repositoryIdParamSchema = z.object({
  id: z.string().uuid(),
});

export interface SettingsRouteDeps {
  sessionSecret: string;
  store: SettingsApiStore;
}

export async function registerSettingsRoutes(
  app: FastifyInstance,
  deps: SettingsRouteDeps,
): Promise<void> {
  const requireAuth = createRequireAuth(deps.sessionSecret);

  app.get(
    "/api/repositories/:id/settings",
    { preHandler: requireAuth },
    async (request, reply) => {
      const params = repositoryIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "Invalid repository ID" });
      }

      const repo = await deps.store.getRepositoryOwnership(params.data.id);
      if (!repo) {
        return reply.code(404).send({ error: "Repository not found" });
      }

      try {
        assertRepoAccess(repo.ownerUserId, request.user!.userId);
      } catch (error) {
        if (error instanceof ForbiddenError) {
          return reply.code(403).send({ error: "Forbidden" });
        }
        throw error;
      }

      const existing = await deps.store.getRepoSettings(params.data.id);
      const response: RepoSettingsResponse = {
        repoId: repo.id,
        repoFullName: repo.fullName,
        settings: existing?.settings ?? {
          ...DEFAULT_REPO_SETTINGS,
          focusAreas: [...DEFAULT_REPO_SETTINGS.focusAreas],
          ignoredPaths: [...DEFAULT_REPO_SETTINGS.ignoredPaths],
        },
        updatedAt: existing?.updatedAt ?? null,
      };

      return reply.code(200).send(response);
    },
  );

  app.put(
    "/api/repositories/:id/settings",
    { preHandler: requireAuth },
    async (request, reply) => {
      const params = repositoryIdParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: "Invalid repository ID" });
      }

      const body = repoSettingsSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          error: "Invalid repository settings",
          issues: body.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        });
      }

      const repo = await deps.store.getRepositoryOwnership(params.data.id);
      if (!repo) {
        return reply.code(404).send({ error: "Repository not found" });
      }

      try {
        assertRepoAccess(repo.ownerUserId, request.user!.userId);
      } catch (error) {
        if (error instanceof ForbiddenError) {
          return reply.code(403).send({ error: "Forbidden" });
        }
        throw error;
      }

      const saved = await deps.store.upsertRepoSettings(
        params.data.id,
        body.data,
      );

      const response: RepoSettingsResponse = {
        repoId: repo.id,
        repoFullName: repo.fullName,
        settings: saved.settings,
        updatedAt: saved.updatedAt,
      };

      return reply.code(200).send(response);
    },
  );
}
