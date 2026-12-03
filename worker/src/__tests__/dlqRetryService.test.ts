import { randomUUID } from "crypto";

import { Queue, Worker } from "bullmq";
import { describe, expect, it } from "vitest";

import {
  createNewRedisInstance,
  getQueuePrefix,
  redisQueueRetryOptions,
} from "@langfuse/shared/src/server";
import {
  DlqRetryService,
  getDlqRetryDelayMs,
} from "../services/dlq/dlqRetryService";

describe("DlqRetryService", () => {
  it("computes the retry delay from serialized payload timestamps", () => {
    const nowMs = Date.parse("2026-01-01T00:10:00.000Z");

    expect(getDlqRetryDelayMs("2026-01-01T00:00:00.000Z", nowMs)).toBe(
      600_000,
    );
    expect(
      getDlqRetryDelayMs(Date.parse("2026-01-01T00:09:00.000Z"), nowMs),
    ).toBe(60_000);
    expect(getDlqRetryDelayMs("not-a-date", nowMs)).toBeUndefined();
    expect(getDlqRetryDelayMs(undefined, nowMs)).toBeUndefined();
  });

  it("retries a failed job until its DLQ retry budget is spent", async () => {
    const queueName = `dlq-retry-${randomUUID()}`;
    const redis = createNewRedisInstance({
      enableOfflineQueue: false,
      ...redisQueueRetryOptions,
    });
    if (!redis) throw new Error("Failed to create redis instance");

    const queue = new Queue(queueName, {
      connection: redis,
      prefix: getQueuePrefix(queueName),
    });
    const worker = new Worker(
      queueName,
      async () => {
        throw new Error("always fails");
      },
      { connection: redis, prefix: getQueuePrefix(queueName) },
    );

    const waitForFailedAttempts = async (jobId: string, expected: number) => {
      const deadline = Date.now() + 15_000;
      while (true) {
        const job = await queue.getJob(jobId);
        if (
          job?.attemptsMade === expected &&
          (await job.getState()) === "failed"
        ) {
          return;
        }
        if (Date.now() > deadline) {
          throw new Error(`Timed out waiting for ${expected} failed attempts`);
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    };

    try {
      const job = await queue.add(
        "job",
        { timestamp: "not-a-date", payload: { projectId: "project-1" } },
        { attempts: 2 },
      );
      await waitForFailedAttempts(job.id!, 2);

      await DlqRetryService.retryFailedJobs(queue, queueName, 2);
      await waitForFailedAttempts(job.id!, 3);

      await DlqRetryService.retryFailedJobs(queue, queueName, 2);
      await waitForFailedAttempts(job.id!, 4);

      await DlqRetryService.retryFailedJobs(queue, queueName, 2);
      // Give an unexpected retry time to be picked up by the worker.
      await new Promise((resolve) => setTimeout(resolve, 500));

      const exhaustedJob = await queue.getJob(job.id!);
      expect(await exhaustedJob?.getState()).toBe("failed");
      expect(exhaustedJob?.attemptsMade).toBe(4);
    } finally {
      await worker.close();
      await queue.obliterate({ force: true });
      await queue.close();
      redis.disconnect();
    }
  }, 30_000);
});
