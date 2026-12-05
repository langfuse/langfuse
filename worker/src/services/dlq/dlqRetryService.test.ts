import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getQueue: vi.fn(),
  recordHistogram: vi.fn(),
  logger: {
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("@langfuse/shared/src/server", () => ({
  getQueue: mocks.getQueue,
  logger: mocks.logger,
  QueueName: {
    ProjectDelete: "project-delete",
    TraceDelete: "trace-delete",
    ScoreDelete: "score-delete",
    BatchActionQueue: "batch-action",
    DataRetentionProcessingQueue: "data-retention",
  },
  recordHistogram: mocks.recordHistogram,
}));

vi.mock("../../env", () => ({
  env: {
    QUEUE_CONSUMER_DEAD_LETTER_RETRY_MAX_RETRIES: 2,
  },
}));

import { DlqRetryService } from "./dlqRetryService";

type TestJobData = {
  payload: { projectId: string };
  timestamp: unknown;
  dlqRetryCount?: number;
};

type TestJob = {
  id: string;
  data: TestJobData;
  retry: () => Promise<void>;
  updateData: ReturnType<typeof vi.fn>;
};

function createFailedJob(params: {
  timestamp: unknown;
  dlqRetryCount?: number;
  retry?: () => Promise<void>;
}): TestJob {
  let job: TestJob;
  job = {
    id: "job-1",
    data: {
      payload: { projectId: "project-1" },
      timestamp: params.timestamp,
      ...(params.dlqRetryCount === undefined
        ? {}
        : { dlqRetryCount: params.dlqRetryCount }),
    },
    retry: params.retry ?? vi.fn().mockResolvedValue(undefined),
    updateData: vi.fn(async (data: TestJobData) => {
      job.data = data;
    }),
  };
  return job;
}

function configureProjectDeleteQueue(job: ReturnType<typeof createFailedJob>) {
  const queue = {
    getFailed: vi.fn().mockResolvedValue([job]),
  };
  mocks.getQueue.mockImplementation((queueName: string) =>
    queueName === "project-delete" ? queue : null,
  );
  return queue;
}

describe("DlqRetryService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("records the delay for an ISO timestamp and persists a successful DLQ retry", async () => {
    const timestamp = new Date(Date.now() - 1_000).toISOString();
    const job = createFailedJob({ timestamp });
    configureProjectDeleteQueue(job);

    await DlqRetryService.retryDeadLetterQueue();

    expect(mocks.recordHistogram).toHaveBeenCalledWith(
      "langfuse.dlq_retry_delay",
      expect.any(Number),
      {
        unit: "milliseconds",
        projectId: "project-1",
        queueName: "project-delete",
      },
    );
    expect(job.retry).toHaveBeenCalledOnce();
    expect(job.updateData).toHaveBeenCalledWith({
      ...job.data,
      dlqRetryCount: 1,
    });
  });

  it("accepts numeric timestamps", async () => {
    const job = createFailedJob({ timestamp: Date.now() - 1_000 });
    configureProjectDeleteQueue(job);

    await DlqRetryService.retryDeadLetterQueue();

    expect(mocks.recordHistogram).toHaveBeenCalledOnce();
    expect(job.retry).toHaveBeenCalledOnce();
  });

  it("skips only the delay metric when the timestamp is invalid", async () => {
    const job = createFailedJob({ timestamp: "not-a-date" });
    configureProjectDeleteQueue(job);

    await DlqRetryService.retryDeadLetterQueue();

    expect(mocks.recordHistogram).not.toHaveBeenCalled();
    expect(job.retry).toHaveBeenCalledOnce();
    expect(job.updateData).toHaveBeenCalledOnce();
  });

  it("does not retry a job after the configured DLQ retry limit", async () => {
    const job = createFailedJob({
      timestamp: Date.now(),
      dlqRetryCount: 2,
    });
    configureProjectDeleteQueue(job);

    await DlqRetryService.retryDeadLetterQueue();

    expect(job.retry).not.toHaveBeenCalled();
    expect(job.updateData).not.toHaveBeenCalled();
  });

  it("restores the DLQ retry count when BullMQ rejects the retry", async () => {
    const job = createFailedJob({
      timestamp: Date.now(),
      retry: vi.fn().mockRejectedValue(new Error("retry rejected")),
    });
    const originalData = { ...job.data };
    configureProjectDeleteQueue(job);

    await DlqRetryService.retryDeadLetterQueue();

    expect(job.retry).toHaveBeenCalledOnce();
    expect(job.updateData).toHaveBeenNthCalledWith(1, {
      ...originalData,
      dlqRetryCount: 1,
    });
    expect(job.updateData).toHaveBeenNthCalledWith(2, originalData);
    expect(job.data).toEqual(originalData);
  });

  it("does not requeue a job when its retry budget cannot be persisted", async () => {
    const job = createFailedJob({ timestamp: Date.now() });
    job.updateData = vi.fn().mockRejectedValue(new Error("Redis write failed"));
    configureProjectDeleteQueue(job);

    await DlqRetryService.retryDeadLetterQueue();

    expect(job.updateData).toHaveBeenCalledOnce();
    expect(job.retry).not.toHaveBeenCalled();
  });

  it("keeps the persisted retry count across sweeps and stops at the limit", async () => {
    const job = createFailedJob({ timestamp: Date.now() });
    configureProjectDeleteQueue(job);

    await DlqRetryService.retryDeadLetterQueue();
    expect(job.data.dlqRetryCount).toBe(1);

    await DlqRetryService.retryDeadLetterQueue();
    expect(job.data.dlqRetryCount).toBe(2);

    await DlqRetryService.retryDeadLetterQueue();

    expect(job.retry).toHaveBeenCalledTimes(2);
  });
});
