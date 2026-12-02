import PgBoss from "pg-boss";
import {
  buildReviewJobSingletonKey,
  prReviewJobPayloadSchema,
  type PrReviewJobPayload,
} from "./types.js";

export const PR_REVIEW_QUEUE = "pr-review";

export const PR_REVIEW_RETRY_OPTIONS = {
  retryLimit: 3,
  retryDelay: 15,
  retryBackoff: true,
} as const;

export type PrReviewJobHandler = (
  payload: PrReviewJobPayload,
  job: PgBoss.Job<PrReviewJobPayload>,
) => Promise<void>;

export interface ReviewQueue {
  boss: PgBoss;
  start(): Promise<void>;
  stop(): Promise<void>;
  enqueuePrReview(payload: PrReviewJobPayload): Promise<string | null>;
  registerWorker(
    handler: PrReviewJobHandler,
    options?: PgBoss.WorkOptions,
  ): Promise<string>;
}

/**
 * Creates a PostgreSQL-backed pg-boss job queue wrapper for PR reviews.
 */
export function createReviewQueue(connectionString: string): ReviewQueue {
  const boss = new PgBoss(connectionString);

  return {
    boss,

    async start(): Promise<void> {
      await boss.start();
      await boss.createQueue(PR_REVIEW_QUEUE);
    },

    async stop(): Promise<void> {
      await boss.stop({ graceful: true });
    },

    async enqueuePrReview(
      payload: PrReviewJobPayload,
    ): Promise<string | null> {
      const validated = prReviewJobPayloadSchema.parse(payload);
      const sendOptions: PgBoss.SendOptions = {
        ...PR_REVIEW_RETRY_OPTIONS,
        ...(validated.forceRerun
          ? {}
          : { singletonKey: buildReviewJobSingletonKey(validated) }),
      };

      return boss.send(PR_REVIEW_QUEUE, validated, sendOptions);
    },

    async registerWorker(
      handler: PrReviewJobHandler,
      options?: PgBoss.WorkOptions,
    ): Promise<string> {
      const workHandler: PgBoss.WorkHandler<PrReviewJobPayload> = async (
        jobs,
      ) => {
        for (const job of jobs) {
          const validated = prReviewJobPayloadSchema.parse(job.data);
          await handler(validated, job);
        }
      };

      if (options) {
        return boss.work<PrReviewJobPayload>(
          PR_REVIEW_QUEUE,
          options,
          workHandler,
        );
      }

      return boss.work<PrReviewJobPayload>(PR_REVIEW_QUEUE, workHandler);
    },
  };
}
