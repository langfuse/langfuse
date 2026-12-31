import { Queue } from "bullmq";
import { QueueName, type TQueueJobTypes } from "../queues";
import {
  createNewRedisInstance,
  redisQueueRetryOptions,
  getQueuePrefix,
} from "./redis";
import { logger } from "../logger";

/**
 * Delayed polls of MCP tasks Halo started. Each job reads its task once and
 * enqueues the next poll itself, so BullMQ never retries a job on its own.
 */
export class InAppAgentTaskPollQueue {
  private static instance: Queue<
    TQueueJobTypes[QueueName.InAppAgentTaskPollQueue]
  > | null = null;

  public static getInstance(): Queue<
    TQueueJobTypes[QueueName.InAppAgentTaskPollQueue]
  > | null {
    if (InAppAgentTaskPollQueue.instance) {
      return InAppAgentTaskPollQueue.instance;
    }

    const newRedis = createNewRedisInstance({
      enableOfflineQueue: false,
      ...redisQueueRetryOptions,
    });

    InAppAgentTaskPollQueue.instance = newRedis
      ? new Queue<TQueueJobTypes[QueueName.InAppAgentTaskPollQueue]>(
          QueueName.InAppAgentTaskPollQueue,
          {
            connection: newRedis,
            prefix: getQueuePrefix(QueueName.InAppAgentTaskPollQueue),
            defaultJobOptions: {
              removeOnComplete: true,
              removeOnFail: 100,
              attempts: 1,
            },
          },
        )
      : null;

    InAppAgentTaskPollQueue.instance?.on("error", (err) => {
      logger.error("InAppAgentTaskPollQueue error", err);
    });

    return InAppAgentTaskPollQueue.instance;
  }
}
