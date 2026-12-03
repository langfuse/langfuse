import { Queue } from "bullmq";
import {
  logger,
  QueueName,
  recordHistogram,
} from "@langfuse/shared/src/server";
import { getQueue } from "@langfuse/shared/src/server";
import { env } from "../../env";

// Stored on the BullMQ job hash; BullMQ leaves unknown fields untouched on
// retry and deletes them together with the job.
const DLQ_RETRY_COUNT_FIELD = "langfuseDlqRetryCount";

const FAILED_JOBS_PAGE_SIZE = 1000;

type FailedJobOutcome = "retried" | "exhausted" | "errored" | "seen";

// Guarded so that a job removed right after its retry (e.g. removeOnComplete)
// does not leave behind a hash holding only the counter.
const INCREMENT_DLQ_RETRY_COUNT_SCRIPT = `
if redis.call("EXISTS", KEYS[1]) == 1 then
  return redis.call("HINCRBY", KEYS[1], ARGV[1], 1)
end
return nil
`;

/**
 * Job payload timestamps are typed as `Date`, but BullMQ stores job data as
 * JSON, so they arrive as ISO strings (or numbers from older producers).
 *
 * @internal
 */
export const getDlqRetryDelayMs = (
  timestamp: unknown,
  nowMs: number,
): number | undefined => {
  if (
    typeof timestamp !== "number" &&
    typeof timestamp !== "string" &&
    !(timestamp instanceof Date)
  ) {
    return undefined;
  }
  const timestampMs = new Date(timestamp).getTime();
  return Number.isFinite(timestampMs) ? nowMs - timestampMs : undefined;
};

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
    for (const queueName of DlqRetryService.retryQueues) {
      const queue = getQueue(queueName);

      if (!queue) {
        logger.error(`Queue ${queueName} not found`);
        continue;
      }

      await DlqRetryService.retryFailedJobs(
        queue,
        queueName,
        env.LANGFUSE_DEAD_LETTER_RETRY_MAX_RETRIES,
      );
    }
  }

  /**
   * Moves each failed job back to waiting unless it has already been retried
   * `maxRetries` times by this sweep. Exhausted jobs stay in the failed set.
   */
  public static async retryFailedJobs(
    queue: Queue,
    queueName: string,
    maxRetries: number,
  ) {
    const seenJobIds = new Set<string>();
    const outcomes: Record<FailedJobOutcome, number> = {
      retried: 0,
      exhausted: 0,
      errored: 0,
      seen: 0,
    };
    // Retried jobs leave the failed set, so only jobs that stay in it advance
    // the offset.
    let offset = 0;

    while (true) {
      const jobIds = await queue.getRanges(
        ["failed"],
        offset,
        offset + FAILED_JOBS_PAGE_SIZE - 1,
      );
      if (jobIds.length === 0) break;

      const retryCounts = await DlqRetryService.readDlqRetryCounts(
        queue,
        jobIds,
      );

      let remainingInFailedSet = 0;
      for (const [index, jobId] of jobIds.entries()) {
        const outcome = await DlqRetryService.processFailedJob({
          queue,
          queueName,
          jobId,
          retryCount: retryCounts[index],
          maxRetries,
          seenJobIds,
        });
        outcomes[outcome]++;
        if (outcome !== "retried") remainingInFailedSet++;
      }

      if (jobIds.length < FAILED_JOBS_PAGE_SIZE) break;
      offset += remainingInFailedSet;
    }

    logger.info(
      `Dead letter retry for queue ${queueName}: retried ${outcomes.retried}, skipped ${outcomes.exhausted} after ${maxRetries} retries, errored ${outcomes.errored}`,
    );
  }

  private static async readDlqRetryCounts(
    queue: Queue,
    jobIds: string[],
  ): Promise<Array<number | Error>> {
    const client = await queue.client;
    const pipeline = client.pipeline();
    for (const jobId of jobIds) {
      pipeline.hget(queue.toKey(jobId), DLQ_RETRY_COUNT_FIELD);
    }
    const results = (await pipeline.exec()) ?? [];
    return jobIds.map((_, index) => {
      const [error, rawCount] = results[index] ?? [null, null];
      return error ?? Number(rawCount ?? 0);
    });
  }

  private static async processFailedJob(params: {
    queue: Queue;
    queueName: string;
    jobId: string;
    retryCount: number | Error;
    maxRetries: number;
    seenJobIds: Set<string>;
  }): Promise<FailedJobOutcome> {
    const { queue, queueName, jobId, retryCount, maxRetries, seenJobIds } =
      params;

    if (seenJobIds.has(jobId)) return "seen";
    seenJobIds.add(jobId);

    if (retryCount instanceof Error) {
      logger.error(
        `Failed to read DLQ retry count of job ${jobId} in queue ${queueName}`,
        retryCount,
      );
      return "errored";
    }
    if (retryCount >= maxRetries) return "exhausted";

    const isRetried = await DlqRetryService.retryJob(queue, queueName, jobId);
    return isRetried ? "retried" : "errored";
  }

  private static async retryJob(
    queue: Queue,
    queueName: string,
    jobId: string,
  ): Promise<boolean> {
    try {
      const job = await queue.getJob(jobId);
      if (!job) {
        logger.warn(`Failed job ${jobId} in queue ${queueName} not found`);
        return false;
      }

      const delayMs = getDlqRetryDelayMs(job.data?.timestamp, Date.now());
      if (delayMs !== undefined) {
        recordHistogram("langfuse.dlq_retry_delay", delayMs, {
          unit: "milliseconds",
          projectId: job.data?.payload?.projectId,
          queueName,
        });
      }

      await job.retry();
    } catch (error) {
      logger.error(
        `Failed to retry job ${jobId} in queue ${queueName}:`,
        error,
      );
      return false;
    }

    // Counted only after the job left the failed set, so a rejected retry
    // does not use up its budget.
    try {
      const client = await queue.client;
      await client.eval(
        INCREMENT_DLQ_RETRY_COUNT_SCRIPT,
        1,
        queue.toKey(jobId),
        DLQ_RETRY_COUNT_FIELD,
      );
    } catch (error) {
      logger.error(
        `Failed to record DLQ retry of job ${jobId} in queue ${queueName}:`,
        error,
      );
    }
    logger.info(`Retried job ${jobId} in queue ${queueName}`);
    return true;
  }
}
