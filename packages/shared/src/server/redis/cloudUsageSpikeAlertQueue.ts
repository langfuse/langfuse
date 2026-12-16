import { Queue } from "bullmq";
import { env } from "../../env";
import { QueueName, QueueJobs } from "../queues";
import { createBullMQQueueOptionsWithRedis } from "./redis";
import { scheduleRecurringJob } from "./scheduleRecurringJob";
import { logger } from "../logger";

export class CloudUsageSpikeAlertQueue {
  private static instance: Queue | null = null;

  public static getInstance(): Queue | null {
    if (!env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) {
      return null;
    }

    if (CloudUsageSpikeAlertQueue.instance) {
      return CloudUsageSpikeAlertQueue.instance;
    }

    const queueOptionsWithRedis = createBullMQQueueOptionsWithRedis(
      QueueName.CloudUsageSpikeAlertQueue,
    );
    CloudUsageSpikeAlertQueue.instance = queueOptionsWithRedis
      ? new Queue(QueueName.CloudUsageSpikeAlertQueue, {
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

    CloudUsageSpikeAlertQueue.instance?.on("error", (err) => {
      logger.error("[CloudUsageSpikeAlertQueue] error", err);
    });

    if (CloudUsageSpikeAlertQueue.instance) {
      logger.info(
        "[CloudUsageSpikeAlertQueue] Scheduling daily recurring job",
        {
          pattern: "0 1 * * *",
          description: "Daily at 01:00 UTC",
          timestamp: new Date().toISOString(),
        },
      );

      scheduleRecurringJob(CloudUsageSpikeAlertQueue.instance, {
        jobName: QueueJobs.CloudUsageSpikeAlertJob,
        pattern: "0 1 * * *",
      });
    }

    return CloudUsageSpikeAlertQueue.instance;
  }
}
