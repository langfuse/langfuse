import { Queue } from "bullmq";
import { QueueName, QueueJobs } from "../queues";
import { createBullMQQueueOptionsWithRedis } from "./redis";
import { scheduleRecurringJob } from "./scheduleRecurringJob";
import { logger } from "../logger";

/** OAuthCleanupQueue runs the daily deletion of expired OAuth tokens, grants and flow state. */
export class OAuthCleanupQueue {
  private static instance: Queue | null = null;

  public static getInstance(): Queue | null {
    if (OAuthCleanupQueue.instance) {
      return OAuthCleanupQueue.instance;
    }

    const queueOptionsWithRedis = createBullMQQueueOptionsWithRedis(
      QueueName.OAuthCleanupQueue,
    );
    OAuthCleanupQueue.instance = queueOptionsWithRedis
      ? new Queue(QueueName.OAuthCleanupQueue, {
          ...queueOptionsWithRedis,
          defaultJobOptions: {
            removeOnComplete: true,
            removeOnFail: 100,
            attempts: 3,
            backoff: {
              type: "exponential",
              delay: 5000,
            },
          },
        })
      : null;

    OAuthCleanupQueue.instance?.on("error", (err) => {
      logger.error("OAuthCleanupQueue error", err);
    });

    if (OAuthCleanupQueue.instance) {
      scheduleRecurringJob(OAuthCleanupQueue.instance, {
        jobName: QueueJobs.OAuthCleanupJob,
        pattern: "19 2 * * *", // every day at 2:19am
      });
    }

    return OAuthCleanupQueue.instance;
  }
}
