import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  assertRepoAccess,
  createRequireAuth,
  ForbiddenError,
} from "../middleware/auth.js";
import type {
  InstallationRepoSyncInput,
  RepositoriesApiStore,
} from "../services/dashboard-store.js";

const repositoryIdParamSchema = z.object({
  id: z.string().uuid(),
});

const installationRepoItemSchema = z.object({
  id: z.number().int().positive(),
  full_name: z.string().min(1),
  private: z.boolean().default(false),
});

const installationWebhookSchema = z.object({
  action: z.enum([
    "created",
    "deleted",
    "suspend",
    "unsuspend",
    "added",
    "removed",
  ]),
  installation: z.object({
    id: z.number().int().positive(),
    account: z
      .object({
        id: z.number().int().positive(),
      })
      .optional(),
  }),
  repositories: z.array(installationRepoItemSchema).optional(),
  repositories_added: z.array(installationRepoItemSchema).optional(),
  repositories_removed: z.array(installationRepoItemSchema).optional(),
});

export interface RepositoryRouteDeps {
  sessionSecret: string;
  store: RepositoriesApiStore;
  syncUserRepositories?: (
    githubUserId: number,
  ) => Promise<InstallationRepoSyncInput[]>;
}

export type InstallationSyncStore = Pick<
  RepositoriesApiStore,
  "upsertInstalledRepositories" | "deactivateInstallation" | "deactivateRepositories"
>;

/**
 * Synchronizes GitHub App `installation` and `installation_repositories` webhook
 * events into the repository store.
 */
export async function handleInstallationEvent(
  payload: unknown,
  store: InstallationSyncStore,
): Promise<{ status: "synced" | "ignored"; action?: string }> {
  const parsed = installationWebhookSchema.safeParse(payload);
  if (!parsed.success) {
    return { status: "ignored" };
  }

  const { action, installation, repositories, repositories_added, repositories_removed } =
    parsed.data;
  const ownerGithubUserId = installation.account?.id ?? null;

  const toSyncInputs = (
    items: Array<z.infer<typeof installationRepoItemSchema>>,
  ): InstallationRepoSyncInput[] =>
    items.map((repo) => ({
      githubRepoId: repo.id,
      githubInstallationId: installation.id,
      ownerGithubUserId,
      fullName: repo.full_name,
      isPrivate: repo.private,
    }));

  switch (action) {
    case "created":
    case "unsuspend": {
      if (repositories && repositories.length > 0) {
        await store.upsertInstalledRepositories(toSyncInputs(repositories));
      }
      return { status: "synced", action };
    }
    case "deleted":
    case "suspend": {
      await store.deactivateInstallation(installation.id);
      return { status: "synced", action };
    }
    case "added": {
      if (repositories_added && repositories_added.length > 0) {
        await store.upsertInstalledRepositories(
          toSyncInputs(repositories_added),
        );
      }
      return { status: "synced", action };
    }
    case "removed": {
      if (repositories_removed && repositories_removed.length > 0) {
        await store.deactivateRepositories(
          installation.id,
          repositories_removed.map((repo) => repo.id),
        );
      }
      return { status: "synced", action };
    }
  }
}

export async function registerRepositoryRoutes(
  app: FastifyInstance,
  deps: RepositoryRouteDeps,
): Promise<void> {
  const requireAuth = createRequireAuth(deps.sessionSecret);

  app.get(
    "/api/repositories",
    { preHandler: requireAuth },
    async (request, reply) => {
      let items = await deps.store.listRepositoriesByOwner(
        request.user!.userId,
      );
      if (items.length === 0 && deps.syncUserRepositories) {
        try {
          const synced = await deps.syncUserRepositories(
            request.user!.githubUserId,
          );
          if (synced.length > 0) {
            await deps.store.upsertInstalledRepositories(synced);
            items = await deps.store.listRepositoriesByOwner(
              request.user!.userId,
            );
          }
        } catch (err) {
          request.log.warn(
            { err, userId: request.user!.userId },
            "Auto-sync repositories from GitHub failed",
          );
        }
      }
      return reply.code(200).send({ items });
    },
  );

  app.post(
    "/api/repositories/sync",
    { preHandler: requireAuth },
    async (request, reply) => {
      if (!deps.syncUserRepositories) {
        return reply
          .code(501)
          .send({ error: "GitHub repository sync is not configured" });
      }
      const synced = await deps.syncUserRepositories(
        request.user!.githubUserId,
      );
      if (synced.length > 0) {
        await deps.store.upsertInstalledRepositories(synced);
      }
      const items = await deps.store.listRepositoriesByOwner(
        request.user!.userId,
      );
      return reply.code(200).send({ items, syncedCount: synced.length });
    },
  );

  app.delete(
    "/api/repositories/:id",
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

      await deps.store.deleteRepository(params.data.id, request.user!.userId);
      return reply.code(204).send();
    },
  );
}
