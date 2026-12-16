import { Queue } from "bullmq";
import { QueueName, QueueJobs } from "../queues";
import { createBullMQQueueOptionsWithRedis } from "./redis";
import { scheduleRecurringJob } from "./scheduleRecurringJob";
import { logger } from "../logger";

/**
 * How often the blob export scheduler runs, in minutes. 60 must be a multiple
 * of it: the worker rounds export times down to multiples of it in UTC, which
 * match the cron runs only then.
 */
export const BLOB_STORAGE_SCHEDULER_INTERVAL_MINUTES = 20;

export class BlobStorageIntegrationQueue {
  private static instance: Queue | null = null;

  public static getInstance(): Queue | null {
    if (BlobStorageIntegrationQueue.instance) {
      return BlobStorageIntegrationQueue.instance;
    }

    const queueOptionsWithRedis = createBullMQQueueOptionsWithRedis(
      QueueName.BlobStorageIntegrationQueue,
    );
    BlobStorageIntegrationQueue.instance = queueOptionsWithRedis
      ? new Queue(QueueName.BlobStorageIntegrationQueue, {
          ...queueOptionsWithRedis,
          defaultJobOptions: {
            removeOnComplete: true,
            removeOnFail: { age: 7 * 24 * 3600, count: 1000 },
            attempts: 5,
            backoff: {
              type: "exponential",
              delay: 5000,
            },
          },
        })
      : null;

    BlobStorageIntegrationQueue.instance?.on("error", (err) => {
      logger.error("BlobStorageIntegrationQueue error", err);
    });

    if (BlobStorageIntegrationQueue.instance) {
      logger.debug("Scheduling jobs for BlobStorageIntegrationQueue");
      scheduleRecurringJob(BlobStorageIntegrationQueue.instance, {
        jobName: QueueJobs.BlobStorageIntegrationJob,
        pattern: `*/${BLOB_STORAGE_SCHEDULER_INTERVAL_MINUTES} * * * *`,
        // UTC, so the runs match the worker's rounding in any host timezone.
        tz: "UTC",
        previousPatterns: ["20 * * * *"], // old hourly schedule
      });
    }

    return BlobStorageIntegrationQueue.instance;
  }
}
