import { DEFAULT_AGENT_LIMITS } from "@reviewpilot/shared";
import { describe, expect, it, vi } from "vitest";
import {
  checkDailyRepoQuota,
  getStartOfUtcDay,
} from "../src/lib/rate-limit.js";
import {
  buildReviewJobSingletonKey,
  prReviewJobPayloadSchema,
  type PrReviewJobPayload,
} from "../src/queue/types.js";

const validPayload: PrReviewJobPayload = {
  deliveryId: "delivery-001",
  installationId: 1001,
  githubRepoId: 555123,
  repoFullName: "acme/reviewpilot",
  isPrivate: false,
  prNumber: 17,
  prTitle: "Add webhook signature verification",
  prUrl: "https://github.com/acme/reviewpilot/pull/17",
  commitSha: "0123456789abcdef0123456789abcdef01234567",
  action: "opened",
};

describe("buildReviewJobSingletonKey", () => {
  it("builds a deterministic key for normal webhook events", () => {
    const key1 = buildReviewJobSingletonKey(validPayload);
    const key2 = buildReviewJobSingletonKey({
      ...validPayload,
      forceRerun: false,
    });

    expect(key1).toBe(
      "pr-review:555123:17:0123456789abcdef0123456789abcdef01234567",
    );
    expect(key2).toBe(key1);
  });

  it("generates unique keys when forceRerun is true", () => {
    const key1 = buildReviewJobSingletonKey({
      ...validPayload,
      forceRerun: true,
    });
    const key2 = buildReviewJobSingletonKey({
      ...validPayload,
      forceRerun: true,
    });

    expect(key1).toContain(
      "pr-review:555123:17:0123456789abcdef0123456789abcdef01234567:rerun:",
    );
    expect(key2).toContain(
      "pr-review:555123:17:0123456789abcdef0123456789abcdef01234567:rerun:",
    );
    expect(key1).not.toBe(key2);
  });
});

describe("prReviewJobPayloadSchema", () => {
  it("validates a complete PR review job payload", () => {
    const parsed = prReviewJobPayloadSchema.parse(validPayload);
    expect(parsed).toEqual(validPayload);

    const withForce = prReviewJobPayloadSchema.parse({
      ...validPayload,
      forceRerun: true,
    });
    expect(withForce.forceRerun).toBe(true);
  });

  it("rejects invalid payloads", () => {
    expect(
      prReviewJobPayloadSchema.safeParse({
        ...validPayload,
        action: "closed",
      }).success,
    ).toBe(false);

    expect(
      prReviewJobPayloadSchema.safeParse({
        ...validPayload,
        prNumber: 0,
      }).success,
    ).toBe(false);

    expect(
      prReviewJobPayloadSchema.safeParse({
        ...validPayload,
        prUrl: "not-a-url",
      }).success,
    ).toBe(false);

    expect(
      prReviewJobPayloadSchema.safeParse({
        ...validPayload,
        commitSha: "abc",
      }).success,
    ).toBe(false);
  });
});

describe("checkDailyRepoQuota", () => {
  it("allows when used is below the daily limit", async () => {
    const countReviewsToday = vi.fn(async () => 0);
    const result = await checkDailyRepoQuota({
      repoId: "repo-uuid-1",
      dailyLimit: 20,
      countReviewsToday,
    });

    expect(result).toEqual({
      allowed: true,
      used: 0,
      limit: 20,
      remaining: 20,
    });
  });

  it("allows at the last remaining slot (used === limit - 1)", async () => {
    const result = await checkDailyRepoQuota({
      repoId: "repo-uuid-1",
      dailyLimit: 5,
      countReviewsToday: async () => 4,
    });

    expect(result).toEqual({
      allowed: true,
      used: 4,
      limit: 5,
      remaining: 1,
    });
  });

  it("denies at exact boundary (used === limit) and above limit", async () => {
    const atLimit = await checkDailyRepoQuota({
      repoId: "repo-uuid-1",
      dailyLimit: 5,
      countReviewsToday: async () => 5,
    });
    expect(atLimit).toEqual({
      allowed: false,
      used: 5,
      limit: 5,
      remaining: 0,
    });

    const overLimit = await checkDailyRepoQuota({
      repoId: "repo-uuid-1",
      dailyLimit: 5,
      countReviewsToday: async () => 8,
    });
    expect(overLimit).toEqual({
      allowed: false,
      used: 8,
      limit: 5,
      remaining: 0,
    });
  });

  it("denies when dailyLimit is 0 and falls back to shared default when omitted", async () => {
    const zeroLimit = await checkDailyRepoQuota({
      repoId: 42,
      dailyLimit: 0,
      countReviewsToday: async () => 0,
    });
    expect(zeroLimit).toEqual({
      allowed: false,
      used: 0,
      limit: 0,
      remaining: 0,
    });

    const defaultLimit = await checkDailyRepoQuota({
      repoId: 42,
      countReviewsToday: async () => 3,
    });
    expect(defaultLimit).toEqual({
      allowed: true,
      used: 3,
      limit: DEFAULT_AGENT_LIMITS.dailyReviewLimitPerRepo,
      remaining: DEFAULT_AGENT_LIMITS.dailyReviewLimitPerRepo - 3,
    });
  });

  it("passes start of UTC day to countReviewsToday", async () => {
    const now = new Date("2026-12-02T18:45:30.500Z");
    const countReviewsToday = vi.fn(async () => 2);

    await checkDailyRepoQuota({
      repoId: "repo-utc",
      dailyLimit: 10,
      countReviewsToday,
      now,
    });

    expect(countReviewsToday).toHaveBeenCalledWith(
      "repo-utc",
      new Date("2026-12-02T00:00:00.000Z"),
    );
    expect(getStartOfUtcDay(now).toISOString()).toBe(
      "2026-12-02T00:00:00.000Z",
    );
  });
});
