import {
  logger,
  QueueName,
  recordHistogram,
} from "@langfuse/shared/src/server";
import { getQueue } from "@langfuse/shared/src/server";
import { env } from "../../env";

export class DlqRetryService {
  private static retryQueues = [
    QueueName.ProjectDelete,
    QueueName.TraceDelete,
    QueueName.ScoreDelete,
    QueueName.BatchActionQueue,
    QueueName.DataRetentionProcessingQueue,
  ] as const;

  // called each 10 minutes, defined by the bull cron job
  public static async retryDeadLetterQueue() {
    logger.info(
      `Retrying dead letter queues for queues: ${DlqRetryService.retryQueues.join(
        ", ",
      )}`,
    );
    const retryQueues = DlqRetryService.retryQueues;
    for (const queueName of retryQueues) {
      const queue = getQueue(queueName);

      if (!queue) {
        logger.error(`Queue ${queueName} not found`);
        continue;
      }

      // Find failed jobs
      const failedJobs = await queue.getFailed();
      logger.info(
        `Found ${failedJobs.length} failed jobs in queue ${queueName}`,
      );
      for (const job of failedJobs) {
        try {
          const retryCount = readDlqRetryCount(job.data.dlqRetryCount);
          if (retryCount >= env.QUEUE_CONSUMER_DEAD_LETTER_RETRY_MAX_RETRIES) {
            logger.info(
              `Skipping exhausted DLQ job ${job.id} in queue ${queueName}`,
              {
                dlqRetryCount: retryCount,
                maxRetries: env.QUEUE_CONSUMER_DEAD_LETTER_RETRY_MAX_RETRIES,
              },
            );
            continue;
          }

          const projectId = job.data.payload.projectId;
          const timestamp = parseJobTimestamp(job.data.timestamp);

          if (timestamp !== undefined) {
            recordHistogram(
              "langfuse.dlq_retry_delay",
              Date.now() - timestamp,
              {
                unit: "milliseconds",
                projectId,
                queueName,
              },
            );
          }

          await job.retry();

          // Persist only after BullMQ accepts the retry, so rejected retries
          // do not consume the DLQ retry budget. The job data survives restarts.
          try {
            await job.updateData({
              ...job.data,
              dlqRetryCount: retryCount + 1,
            });
          } catch (error) {
            logger.error(
              `Retried job ${job.id} in queue ${queueName}, but failed to persist its DLQ retry count:`,
              error,
            );
          }

          logger.info(
            `Retried job ${JSON.stringify(job)} in queue ${queueName}`,
          );
        } catch (error) {
          logger.error(
            `Failed to retry job ${JSON.stringify(job)} in queue ${queueName}:`,
            error,
          );
        }
      }
    }
  }
}

function parseJobTimestamp(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }

  if (typeof value === "string") {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? timestamp : undefined;
  }

  if (value instanceof Date) {
    const timestamp = value.getTime();
    return Number.isFinite(timestamp) ? timestamp : undefined;
  }

  return undefined;
}

function readDlqRetryCount(value: unknown): number {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
    ? value
    : 0;
}
