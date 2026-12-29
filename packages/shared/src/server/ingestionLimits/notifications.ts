import { randomUUID } from "crypto";
import type { Cluster, Redis } from "ioredis";
import type { Queue } from "bullmq";
import { logger } from "../logger";
import { QueueJobs, type QueueName, type TQueueJobTypes } from "../queues";
import { NotificationQueue } from "../redis/notificationQueue";
import { redis as defaultRedis } from "../redis/redis";
import type { BreachedIngestionLimit } from "./types";

const ONE_DAY_SECONDS = 86_400;

/**
 * Queues one email per reached limit and window. Rejected requests repeat until
 * the window resets, so the first one claims the email in Redis. Changing the
 * limit value allows a new email in the same window. Never throws, because the
 * caller is rejecting an ingestion request.
 */
export async function notifyIngestionLimitsReached(
  breachedLimits: BreachedIngestionLimit[],
  options?: {
    redisClient?: Redis | Cluster | null;
    queue?: Pick<
      Queue<TQueueJobTypes[QueueName.NotificationQueue]>,
      "add"
    > | null;
  },
): Promise<void> {
  const redisClient =
    options?.redisClient !== undefined ? options.redisClient : defaultRedis;
  if (!redisClient) return;

  for (const breached of breachedLimits) {
    const { limit, windowKey, retryAfterSeconds, resetsAtIso } = breached;
    const claimKey = `ingestion-limit:{${limit.orgId}}:notified:${limit.id}:${limit.limitValue}:${windowKey}`;

    try {
      const claimed = await redisClient.set(
        claimKey,
        "1",
        "EX",
        retryAfterSeconds + ONE_DAY_SECONDS,
        "NX",
      );
      if (claimed !== "OK") continue;

      try {
        const queue =
          options?.queue !== undefined
            ? options.queue
            : NotificationQueue.getInstance();
        if (!queue) throw new Error("Notification queue is not available");
        await queue.add(QueueJobs.NotificationJob, {
          id: randomUUID(),
          timestamp: new Date(),
          name: QueueJobs.NotificationJob,
          payload: {
            type: "INGESTION_LIMIT_REACHED",
            orgId: limit.orgId,
            ...(limit.projectId ? { projectId: limit.projectId } : {}),
            enforcedByOrg: limit.enforcedByOrg,
            interval: limit.interval,
            limitValue: limit.limitValue,
            resetsAt: resetsAtIso,
          },
        });
      } catch (error) {
        // The next rejected request tries again.
        await redisClient.del(claimKey);
        throw error;
      }
    } catch (error) {
      logger.error("Failed to queue ingestion limit email", {
        error,
        orgId: limit.orgId,
        limitId: limit.id,
      });
    }
  }
}
