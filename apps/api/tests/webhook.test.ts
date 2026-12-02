import { createHmac } from "node:crypto";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { verifyGitHubWebhookSignature } from "../src/lib/github-signature.js";
import type { PrReviewJobPayload } from "../src/queue/types.js";
import {
  registerWebhookRoutes,
  type WebhookRouteDeps,
} from "../src/routes/webhook.js";

const WEBHOOK_SECRET = "test-webhook-secret-value";

function signPayload(body: string | Buffer, secret = WEBHOOK_SECRET): string {
  const digest = createHmac("sha256", secret).update(body).digest("hex");
  return `sha256=${digest}`;
}

function makePullRequestPayload(action: string = "opened") {
  return {
    action,
    installation: { id: 98765 },
    repository: {
      id: 123456,
      full_name: "acme/reviewpilot",
      private: true,
    },
    pull_request: {
      number: 42,
      title: "Fix SQL injection in query builder",
      html_url: "https://github.com/acme/reviewpilot/pull/42",
      head: {
        sha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
      },
    },
  };
}

async function createTestApp(overrides: Partial<WebhookRouteDeps> = {}) {
  const app = Fastify({ logger: false });
  const enqueuePrReview = vi.fn<WebhookRouteDeps["enqueuePrReview"]>(
    async () => "job-uuid-123",
  );

  await registerWebhookRoutes(app, {
    webhookSecret: WEBHOOK_SECRET,
    enqueuePrReview,
    ...overrides,
  });

  return { app, enqueuePrReview };
}

describe("verifyGitHubWebhookSignature", () => {
  it("accepts a valid HMAC-SHA256 signature for Buffer and string bodies", () => {
    const body = JSON.stringify({ hello: "world" });
    const sig = signPayload(body);

    expect(verifyGitHubWebhookSignature(body, sig, WEBHOOK_SECRET)).toBe(true);
    expect(
      verifyGitHubWebhookSignature(Buffer.from(body, "utf8"), sig, WEBHOOK_SECRET),
    ).toBe(true);
  });

  it("rejects empty secret, missing header, wrong prefix, or malformed hex", () => {
    const body = JSON.stringify({ ok: true });
    const validSig = signPayload(body);

    expect(verifyGitHubWebhookSignature(body, validSig, "")).toBe(false);
    expect(verifyGitHubWebhookSignature(body, undefined, WEBHOOK_SECRET)).toBe(
      false,
    );
    expect(verifyGitHubWebhookSignature(body, "sha1=deadbeef", WEBHOOK_SECRET)).toBe(
      false,
    );
    expect(
      verifyGitHubWebhookSignature(body, "sha256=not-hex-at-all!", WEBHOOK_SECRET),
    ).toBe(false);
    expect(
      verifyGitHubWebhookSignature(body, "sha256=abcd", WEBHOOK_SECRET),
    ).toBe(false);
  });

  it("rejects tampered body or mismatched secret", () => {
    const body = JSON.stringify({ number: 1 });
    const sig = signPayload(body);

    expect(
      verifyGitHubWebhookSignature(JSON.stringify({ number: 2 }), sig, WEBHOOK_SECRET),
    ).toBe(false);
    expect(verifyGitHubWebhookSignature(body, sig, "different-secret")).toBe(
      false,
    );
  });
});

describe("POST /webhooks/github", () => {
  it.each(["opened", "synchronize", "reopened"] as const)(
    "returns 202 and enqueues job for valid %s PR event",
    async (action) => {
      const { app, enqueuePrReview } = await createTestApp();
      const rawBody = JSON.stringify(makePullRequestPayload(action));

      const response = await app.inject({
        method: "POST",
        url: "/webhooks/github",
        headers: {
          "content-type": "application/json",
          "x-github-event": "pull_request",
          "x-github-delivery": "delivery-abc-123",
          "x-hub-signature-256": signPayload(rawBody),
        },
        payload: rawBody,
      });

      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual({
        status: "accepted",
        jobId: "job-uuid-123",
      });
      expect(enqueuePrReview).toHaveBeenCalledTimes(1);

      const expectedPayload: PrReviewJobPayload = {
        deliveryId: "delivery-abc-123",
        installationId: 98765,
        githubRepoId: 123456,
        repoFullName: "acme/reviewpilot",
        isPrivate: true,
        prNumber: 42,
        prTitle: "Fix SQL injection in query builder",
        prUrl: "https://github.com/acme/reviewpilot/pull/42",
        commitSha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
        action,
      };
      expect(enqueuePrReview).toHaveBeenCalledWith(expectedPayload);

      await app.close();
    },
  );

  it("returns 401 when signature header is missing", async () => {
    const { app, enqueuePrReview } = await createTestApp();
    const rawBody = JSON.stringify(makePullRequestPayload("opened"));

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      headers: {
        "content-type": "application/json",
        "x-github-event": "pull_request",
      },
      payload: rawBody,
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "Invalid webhook signature" });
    expect(enqueuePrReview).not.toHaveBeenCalled();

    await app.close();
  });

  it("returns 401 when signature is invalid", async () => {
    const { app, enqueuePrReview } = await createTestApp();
    const rawBody = JSON.stringify(makePullRequestPayload("opened"));

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      headers: {
        "content-type": "application/json",
        "x-github-event": "pull_request",
        "x-hub-signature-256": signPayload(rawBody, "wrong-secret"),
      },
      payload: rawBody,
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "Invalid webhook signature" });
    expect(enqueuePrReview).not.toHaveBeenCalled();

    await app.close();
  });

  it("returns 200 ignored for non-PR events", async () => {
    const { app, enqueuePrReview } = await createTestApp();
    const rawBody = JSON.stringify({ zen: "Keep it logically awesome." });

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      headers: {
        "content-type": "application/json",
        "x-github-event": "ping",
        "x-hub-signature-256": signPayload(rawBody),
      },
      payload: rawBody,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ignored" });
    expect(enqueuePrReview).not.toHaveBeenCalled();

    await app.close();
  });

  it.each(["labeled", "closed", "edited"])(
    "returns 200 ignored for unsupported PR action %s",
    async (action) => {
      const { app, enqueuePrReview } = await createTestApp();
      const rawBody = JSON.stringify(makePullRequestPayload(action));

      const response = await app.inject({
        method: "POST",
        url: "/webhooks/github",
        headers: {
          "content-type": "application/json",
          "x-github-event": "pull_request",
          "x-hub-signature-256": signPayload(rawBody),
        },
        payload: rawBody,
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: "ignored" });
      expect(enqueuePrReview).not.toHaveBeenCalled();

      await app.close();
    },
  );

  it("returns 400 for malformed JSON payload with valid signature", async () => {
    const { app, enqueuePrReview } = await createTestApp();
    const rawBody = "{not-valid-json";

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      headers: {
        "content-type": "application/json",
        "x-github-event": "pull_request",
        "x-hub-signature-256": signPayload(rawBody),
      },
      payload: rawBody,
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "Invalid webhook payload" });
    expect(enqueuePrReview).not.toHaveBeenCalled();

    await app.close();
  });

  it("returns 400 for schema-invalid PR payload with valid signature", async () => {
    const { app, enqueuePrReview } = await createTestApp();
    const rawBody = JSON.stringify({
      action: "opened",
      repository: { id: 123, full_name: "acme/repo" },
      // missing installation and pull_request
    });

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      headers: {
        "content-type": "application/json",
        "x-github-event": "pull_request",
        "x-hub-signature-256": signPayload(rawBody),
      },
      payload: rawBody,
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "Invalid webhook payload" });
    expect(enqueuePrReview).not.toHaveBeenCalled();

    await app.close();
  });

  it("returns 200 skipped when daily repo quota is exceeded", async () => {
    const checkQuota = vi.fn(async () => ({
      allowed: false,
      used: 20,
      limit: 20,
      remaining: 0,
    }));
    const { app, enqueuePrReview } = await createTestApp({ checkQuota });
    const rawBody = JSON.stringify(makePullRequestPayload("opened"));

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      headers: {
        "content-type": "application/json",
        "x-github-event": "pull_request",
        "x-hub-signature-256": signPayload(rawBody),
      },
      payload: rawBody,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: "skipped",
      reason: "daily_limit_exceeded",
    });
    expect(checkQuota).toHaveBeenCalledWith(123456);
    expect(enqueuePrReview).not.toHaveBeenCalled();

    await app.close();
  });

  it("scopes raw-body JSON parser to webhook plugin without breaking sibling JSON routes", async () => {
    const { app } = await createTestApp();
    app.post("/api/echo", async (request) => {
      return { received: request.body };
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/echo",
      payload: { ok: true },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ received: { ok: true } });

    await app.close();
  });
});
