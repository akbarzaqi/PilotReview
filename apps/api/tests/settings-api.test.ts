import { DEFAULT_REPO_SETTINGS, type RepoSettingsInput } from "@reviewpilot/shared";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { createSessionToken } from "../src/middleware/auth.js";
import { registerSettingsRoutes } from "../src/routes/settings.js";
import type { SettingsApiStore } from "../src/services/dashboard-store.js";

const SESSION_SECRET = "super-secret-session-signing-key-32bytes";

const ALICE_ID = "11111111-1111-4111-8111-111111111111";
const BOB_ID = "22222222-2222-4222-8222-222222222222";
const REPO_ID = "33333333-3333-4333-8333-333333333333";
const MISSING_REPO_ID = "55555555-5555-4555-8555-555555555555";

function makeAuthHeader(userId: string, login = "alice") {
  const token = createSessionToken(
    { userId, githubUserId: userId === ALICE_ID ? 1001 : 2002, login },
    SESSION_SECRET,
  );
  return { authorization: `Bearer ${token}` };
}

async function createSettingsTestApp(savedSettings: RepoSettingsInput | null = null) {
  const app = Fastify({ logger: false });
  let current = savedSettings;
  let updatedAt: string | null = savedSettings ? "2026-12-01T12:00:00.000Z" : null;

  const store: SettingsApiStore = {
    getRepositoryOwnership: vi.fn(async (repoId: string) =>
      repoId === REPO_ID
        ? { id: REPO_ID, ownerUserId: ALICE_ID, fullName: "acme/reviewpilot" }
        : null,
    ),
    getRepoSettings: vi.fn(async () =>
      current ? { settings: current, updatedAt } : null,
    ),
    upsertRepoSettings: vi.fn(async (_repoId, input) => {
      current = input;
      updatedAt = "2026-12-02T15:00:00.000Z";
      return { settings: input, updatedAt };
    }),
  };

  await registerSettingsRoutes(app, {
    sessionSecret: SESSION_SECRET,
    store,
  });

  return { app, store };
}

describe("Repository Settings API", () => {
  it("GET /api/repositories/:id/settings returns DEFAULT_REPO_SETTINGS when none saved", async () => {
    const { app } = await createSettingsTestApp(null);

    const res = await app.inject({
      method: "GET",
      url: `/api/repositories/${REPO_ID}/settings`,
      headers: makeAuthHeader(ALICE_ID),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      repoId: REPO_ID,
      repoFullName: "acme/reviewpilot",
      settings: DEFAULT_REPO_SETTINGS,
      updatedAt: null,
    });
  });

  it("PUT /api/repositories/:id/settings validates and saves valid settings", async () => {
    const { app, store } = await createSettingsTestApp(null);

    const payload: RepoSettingsInput = {
      focusAreas: ["security", "bug"],
      strictness: "strict",
      allowStyleComments: true,
      customInstructions: "Prioritize auth and SQL safety.",
      ignoredPaths: ["dist/**", "*.lock"],
    };

    const res = await app.inject({
      method: "PUT",
      url: `/api/repositories/${REPO_ID}/settings`,
      headers: makeAuthHeader(ALICE_ID),
      payload,
    });

    expect(res.statusCode).toBe(200);
    expect(store.upsertRepoSettings).toHaveBeenCalledWith(REPO_ID, payload);
    expect(res.json()).toEqual({
      repoId: REPO_ID,
      repoFullName: "acme/reviewpilot",
      settings: payload,
      updatedAt: "2026-12-02T15:00:00.000Z",
    });
  });

  it("PUT /api/repositories/:id/settings returns 400 on invalid payload", async () => {
    const { app, store } = await createSettingsTestApp(null);

    const res = await app.inject({
      method: "PUT",
      url: `/api/repositories/${REPO_ID}/settings`,
      headers: makeAuthHeader(ALICE_ID),
      payload: {
        focusAreas: [],
        strictness: "ultra-hardcore",
        customInstructions: "x".repeat(2001),
      },
    });

    expect(res.statusCode).toBe(400);
    expect(store.upsertRepoSettings).not.toHaveBeenCalled();
  });

  it("rejects cross-user access with 403 and missing repo with 404", async () => {
    const { app } = await createSettingsTestApp(null);

    const getForbidden = await app.inject({
      method: "GET",
      url: `/api/repositories/${REPO_ID}/settings`,
      headers: makeAuthHeader(BOB_ID, "bob"),
    });
    expect(getForbidden.statusCode).toBe(403);

    const putForbidden = await app.inject({
      method: "PUT",
      url: `/api/repositories/${REPO_ID}/settings`,
      headers: makeAuthHeader(BOB_ID, "bob"),
      payload: DEFAULT_REPO_SETTINGS,
    });
    expect(putForbidden.statusCode).toBe(403);

    const notFound = await app.inject({
      method: "GET",
      url: `/api/repositories/${MISSING_REPO_ID}/settings`,
      headers: makeAuthHeader(ALICE_ID),
    });
    expect(notFound.statusCode).toBe(404);
  });
});
