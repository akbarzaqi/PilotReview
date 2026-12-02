import { DEFAULT_AGENT_LIMITS } from "@reviewpilot/shared";

export interface DailyRepoQuotaInput {
  repoId: string | number;
  dailyLimit?: number;
  countReviewsToday: (repoId: string | number, since: Date) => Promise<number>;
  now?: Date;
}

export interface DailyRepoQuotaResult {
  allowed: boolean;
  used: number;
  limit: number;
  remaining: number;
}

/**
 * Returns the start of the current UTC day (00:00:00.000Z) for consistent
 * quota windowing across application instances and PostgreSQL timestamps.
 */
export function getStartOfUtcDay(reference: Date = new Date()): Date {
  return new Date(
    Date.UTC(
      reference.getUTCFullYear(),
      reference.getUTCMonth(),
      reference.getUTCDate(),
      0,
      0,
      0,
      0,
    ),
  );
}

/**
 * Checks whether a repository is within its daily review quota.
 * Decoupled from the persistence layer via `countReviewsToday` for clean
 * unit testing and Drizzle DB wiring.
 */
export async function checkDailyRepoQuota({
  repoId,
  dailyLimit = DEFAULT_AGENT_LIMITS.dailyReviewLimitPerRepo,
  countReviewsToday,
  now,
}: DailyRepoQuotaInput): Promise<DailyRepoQuotaResult> {
  const limit = Math.max(0, Math.floor(dailyLimit));
  const since = getStartOfUtcDay(now);
  const rawUsed = await countReviewsToday(repoId, since);
  const used = Math.max(0, Math.floor(rawUsed));
  const allowed = used < limit;
  const remaining = Math.max(0, limit - used);

  return {
    allowed,
    used,
    limit,
    remaining,
  };
}
