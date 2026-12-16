import { Queue } from "bullmq";
import { QueueJobs, QueueName } from "../queues";
import { createBullMQQueueOptionsWithRedis } from "./redis";
import { scheduleRecurringJob } from "./scheduleRecurringJob";
import { logger } from "../logger";

export class UsageThresholdAlertQueue {
  private static instance: Queue | null = null;

  public static getInstance(): Queue | null {
    if (UsageThresholdAlertQueue.instance) {
      return UsageThresholdAlertQueue.instance;
    }

    const queueOptionsWithRedis = createBullMQQueueOptionsWithRedis(
      QueueName.UsageThresholdAlertQueue,
    );
    UsageThresholdAlertQueue.instance = queueOptionsWithRedis
      ? new Queue(QueueName.UsageThresholdAlertQueue, {
          ...queueOptionsWithRedis,
          defaultJobOptions: {
            removeOnComplete: true,
            removeOnFail: 100,
            attempts: 5,
            backoff: {
              type: "exponential",
              delay: 5000,
            },
          },
        })
      : null;

    UsageThresholdAlertQueue.instance?.on("error", (err) => {
      logger.error("UsageThresholdAlertQueue error", err);
    });

    if (UsageThresholdAlertQueue.instance) {
      // Runs hourly at :25 — staggered from metering (:05), spend alerts (:15),
      // and free-tier usage thresholds (:35). Works on both Cloud and self-hosted.
      scheduleRecurringJob(UsageThresholdAlertQueue.instance, {
        jobName: QueueJobs.UsageThresholdAlertFanOutJob,
        pattern: "25 * * * *",
      });
    }

    return UsageThresholdAlertQueue.instance;
  }
}
