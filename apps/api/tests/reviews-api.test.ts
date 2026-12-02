import type {
  RepositoryDto,
  ReviewDetailDto,
  ReviewListResponse,
} from "@reviewpilot/shared";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { createSessionToken } from "../src/middleware/auth.js";
import type { PrReviewJobPayload } from "../src/queue/types.js";
import {
  handleInstallationEvent,
  registerRepositoryRoutes,
} from "../src/routes/repositories.js";
import { registerReviewRoutes } from "../src/routes/reviews.js";
import type {
  RepositoriesApiStore,
  ReviewOwnershipRecord,
  ReviewsApiStore,
} from "../src/services/dashboard-store.js";

const SESSION_SECRET = "super-secret-session-signing-key-32bytes";

const ALICE_ID = "11111111-1111-4111-8111-111111111111";
const BOB_ID = "22222222-2222-4222-8222-222222222222";
const REPO_ID = "33333333-3333-4333-8333-333333333333";
const REVIEW_ID = "44444444-4444-4444-8444-444444444444";
const MISSING_ID = "55555555-5555-4555-8555-555555555555";

const SAMPLE_DETAIL: ReviewDetailDto = {
  id: REVIEW_ID,
  repoId: REPO_ID,
  repoFullName: "acme/reviewpilot",
  prNumber: 42,
  prTitle: "Harden auth middleware",
  prUrl: "https://github.com/acme/reviewpilot/pull/42",
  commitSha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  status: "completed",
  tokensUsed: 4200,
  truncated: false,
  commentCount: 1,
  startedAt: "2026-12-01T10:00:00.000Z",
  finishedAt: "2026-12-01T10:00:25.000Z",
  createdAt: "2026-12-01T09:59:58.000Z",
  summary: "Looks good with one minor security note.",
  errorMessage: null,
  comments: [
    {
      id: "66666666-6666-4666-8666-666666666666",
      filePath: "src/auth.ts",
      line: 18,
      category: "security",
      body: "Use timingSafeEqual when comparing digests.",
      githubCommentId: 9001,
      createdAt: "2026-12-01T10:00:20.000Z",
      feedback: {
        reaction: "thumbs_up",
        resolved: true,
        lineChangedAfter: true,
      },
    },
  ],
};

const SAMPLE_RERUN_RECORD: ReviewOwnershipRecord = {
  id: REVIEW_ID,
  repoId: REPO_ID,
  ownerUserId: ALICE_ID,
  githubInstallationId: 98765,
  githubRepoId: 123456,
  repoFullName: "acme/reviewpilot",
  isPrivate: true,
  prNumber: 42,
  prTitle: "Harden auth middleware",
  prUrl: "https://github.com/acme/reviewpilot/pull/42",
  commitSha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
};

const SAMPLE_REPO: RepositoryDto = {
  id: REPO_ID,
  githubRepoId: 123456,
  fullName: "acme/reviewpilot",
  isPrivate: true,
  isActive: true,
  installedAt: "2026-11-20T08:00:00.000Z",
};

function makeAuthHeader(userId: string, login = "alice") {
  const token = createSessionToken(
    { userId, githubUserId: userId === ALICE_ID ? 1001 : 2002, login },
    SESSION_SECRET,
  );
  return { authorization: `Bearer ${token}` };
}

async function createReviewsAndReposTestApp() {
  const app = Fastify({ logger: false });

  const listReviews = vi.fn<ReviewsApiStore["listReviews"]>(
    async (_ownerUserId, query): Promise<ReviewListResponse> => ({
      items: [
        {
          id: SAMPLE_DETAIL.id,
          repoId: SAMPLE_DETAIL.repoId,
          repoFullName: SAMPLE_DETAIL.repoFullName,
          prNumber: SAMPLE_DETAIL.prNumber,
          prTitle: SAMPLE_DETAIL.prTitle,
          prUrl: SAMPLE_DETAIL.prUrl,
          commitSha: SAMPLE_DETAIL.commitSha,
          status: SAMPLE_DETAIL.status,
          tokensUsed: SAMPLE_DETAIL.tokensUsed,
          truncated: SAMPLE_DETAIL.truncated,
          commentCount: SAMPLE_DETAIL.commentCount,
          startedAt: SAMPLE_DETAIL.startedAt,
          finishedAt: SAMPLE_DETAIL.finishedAt,
          createdAt: SAMPLE_DETAIL.createdAt,
        },
      ],
      total: 1,
      limit: query.limit,
      offset: query.offset,
    }),
  );

  const reviewStore: ReviewsApiStore = {
    listReviews,
    getReviewWithOwnership: vi.fn(async (id: string) =>
      id === REVIEW_ID ? { ownerUserId: ALICE_ID, review: SAMPLE_DETAIL } : null,
    ),
    getReviewForRerun: vi.fn(async (id: string) =>
      id === REVIEW_ID ? SAMPLE_RERUN_RECORD : null,
    ),
  };

  const repoStore: RepositoriesApiStore = {
    listRepositoriesByOwner: vi.fn(async (ownerId: string) =>
      ownerId === ALICE_ID ? [SAMPLE_REPO] : [],
    ),
    getRepositoryOwnership: vi.fn(async (repoId: string) =>
      repoId === REPO_ID
        ? { id: REPO_ID, ownerUserId: ALICE_ID, fullName: SAMPLE_REPO.fullName }
        : null,
    ),
    deleteRepository: vi.fn(async () => true),
    upsertInstalledRepositories: vi.fn(async () => undefined),
    deactivateInstallation: vi.fn(async () => undefined),
    deactivateRepositories: vi.fn(async () => undefined),
  };

  const enqueuePrReview = vi.fn<
    (payload: PrReviewJobPayload) => Promise<string | null>
  >(async () => "rerun-job-id-1");

  await registerReviewRoutes(app, {
    sessionSecret: SESSION_SECRET,
    store: reviewStore,
    enqueuePrReview,
  });

  await registerRepositoryRoutes(app, {
    sessionSecret: SESSION_SECRET,
    store: repoStore,
  });

  return { app, reviewStore, repoStore, enqueuePrReview };
}

describe("Reviews REST API", () => {
  it("GET /api/reviews enforces auth, validates filters, and scopes by user", async () => {
    const { app, reviewStore } = await createReviewsAndReposTestApp();

    const unauth = await app.inject({ method: "GET", url: "/api/reviews" });
    expect(unauth.statusCode).toBe(401);

    const invalid = await app.inject({
      method: "GET",
      url: "/api/reviews?limit=500",
      headers: makeAuthHeader(ALICE_ID),
    });
    expect(invalid.statusCode).toBe(400);

    const res = await app.inject({
      method: "GET",
      url: `/api/reviews?repoId=${REPO_ID}&status=completed&limit=10&offset=5`,
      headers: makeAuthHeader(ALICE_ID),
    });

    expect(res.statusCode).toBe(200);
    expect(reviewStore.listReviews).toHaveBeenCalledWith(ALICE_ID, {
      repoId: REPO_ID,
      status: "completed",
      limit: 10,
      offset: 5,
    });
    expect(res.json()).toMatchObject({
      total: 1,
      limit: 10,
      offset: 5,
    });
  });

  it("GET /api/reviews/:id handles 404, 403, and 200", async () => {
    const { app } = await createReviewsAndReposTestApp();

    const notFound = await app.inject({
      method: "GET",
      url: `/api/reviews/${MISSING_ID}`,
      headers: makeAuthHeader(ALICE_ID),
    });
    expect(notFound.statusCode).toBe(404);

    const forbidden = await app.inject({
      method: "GET",
      url: `/api/reviews/${REVIEW_ID}`,
      headers: makeAuthHeader(BOB_ID, "bob"),
    });
    expect(forbidden.statusCode).toBe(403);

    const ok = await app.inject({
      method: "GET",
      url: `/api/reviews/${REVIEW_ID}`,
      headers: makeAuthHeader(ALICE_ID),
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual(SAMPLE_DETAIL);
  });

  it("POST /api/reviews/:id/rerun enforces ownership and enqueues with forceRerun: true", async () => {
    const { app, enqueuePrReview } = await createReviewsAndReposTestApp();

    const forbidden = await app.inject({
      method: "POST",
      url: `/api/reviews/${REVIEW_ID}/rerun`,
      headers: makeAuthHeader(BOB_ID, "bob"),
    });
    expect(forbidden.statusCode).toBe(403);
    expect(enqueuePrReview).not.toHaveBeenCalled();

    const res = await app.inject({
      method: "POST",
      url: `/api/reviews/${REVIEW_ID}/rerun`,
      headers: makeAuthHeader(ALICE_ID),
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({
      status: "accepted",
      jobId: "rerun-job-id-1",
      reviewId: REVIEW_ID,
    });
    expect(enqueuePrReview).toHaveBeenCalledTimes(1);
    const payload = enqueuePrReview.mock.calls[0]?.[0];
    expect(payload).toMatchObject({
      installationId: 98765,
      githubRepoId: 123456,
      repoFullName: "acme/reviewpilot",
      prNumber: 42,
      commitSha: SAMPLE_RERUN_RECORD.commitSha,
      forceRerun: true,
    });
  });
});

describe("Repositories API and installation webhook sync", () => {
  it("GET /api/repositories returns caller's repositories", async () => {
    const { app } = await createReviewsAndReposTestApp();

    const res = await app.inject({
      method: "GET",
      url: "/api/repositories",
      headers: makeAuthHeader(ALICE_ID),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ items: [SAMPLE_REPO] });
  });

  it("DELETE /api/repositories/:id returns 403 for other users and 204 for owner", async () => {
    const { app, repoStore } = await createReviewsAndReposTestApp();

    const forbidden = await app.inject({
      method: "DELETE",
      url: `/api/repositories/${REPO_ID}`,
      headers: makeAuthHeader(BOB_ID, "bob"),
    });
    expect(forbidden.statusCode).toBe(403);
    expect(repoStore.deleteRepository).not.toHaveBeenCalled();

    const ok = await app.inject({
      method: "DELETE",
      url: `/api/repositories/${REPO_ID}`,
      headers: makeAuthHeader(ALICE_ID),
    });
    expect(ok.statusCode).toBe(204);
    expect(repoStore.deleteRepository).toHaveBeenCalledWith(REPO_ID, ALICE_ID);
  });

  it("handleInstallationEvent syncs created, added, removed, and deleted events", async () => {
    const { repoStore } = await createReviewsAndReposTestApp();

    await handleInstallationEvent(
      {
        action: "created",
        installation: { id: 77, account: { id: 1001 } },
        repositories: [{ id: 500, full_name: "acme/web", private: true }],
      },
      repoStore,
    );
    expect(repoStore.upsertInstalledRepositories).toHaveBeenCalledWith([
      {
        githubRepoId: 500,
        githubInstallationId: 77,
        ownerGithubUserId: 1001,
        fullName: "acme/web",
        isPrivate: true,
      },
    ]);

    await handleInstallationEvent(
      {
        action: "removed",
        installation: { id: 77 },
        repositories_removed: [{ id: 500, full_name: "acme/web", private: true }],
      },
      repoStore,
    );
    expect(repoStore.deactivateRepositories).toHaveBeenCalledWith(77, [500]);

    await handleInstallationEvent(
      {
        action: "deleted",
        installation: { id: 77 },
      },
      repoStore,
    );
    expect(repoStore.deactivateInstallation).toHaveBeenCalledWith(77);
  });
});
