import { Queue } from "bullmq";
import { QueueName, type TQueueJobTypes } from "../queues";
import {
  createNewRedisInstance,
  redisQueueRetryOptions,
  getQueuePrefix,
} from "./redis";
import { logger } from "../logger";

export class HaloAutomationNotificationQueue {
  private static instance: Queue<
    TQueueJobTypes[QueueName.HaloAutomationNotificationQueue]
  > | null = null;

  public static getInstance(): Queue<
    TQueueJobTypes[QueueName.HaloAutomationNotificationQueue]
  > | null {
    if (HaloAutomationNotificationQueue.instance) {
      return HaloAutomationNotificationQueue.instance;
    }

    const newRedis = createNewRedisInstance({
      enableOfflineQueue: false,
      ...redisQueueRetryOptions,
    });

    HaloAutomationNotificationQueue.instance = newRedis
      ? new Queue<TQueueJobTypes[QueueName.HaloAutomationNotificationQueue]>(
          QueueName.HaloAutomationNotificationQueue,
          {
            connection: newRedis,
            prefix: getQueuePrefix(QueueName.HaloAutomationNotificationQueue),
            defaultJobOptions: {
              removeOnComplete: true,
              removeOnFail: 100,
              attempts: 4,
              backoff: {
                type: "exponential",
                delay: 5_000,
              },
            },
          },
        )
      : null;

    HaloAutomationNotificationQueue.instance?.on("error", (err) => {
      logger.error("HaloAutomationNotificationQueue error", err);
    });

    return HaloAutomationNotificationQueue.instance;
  }
}
