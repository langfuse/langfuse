import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DelayedError } from "bullmq";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  refit: vi.fn(),
}));
vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  QueueJobs: { Topics: "topics", TopicsRuleRefit: "topics-rule-refit" },
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../features/topics/orgContext", () => ({
  withTopicsOrg: (_projectId: string, fn: () => Promise<unknown>) => fn(),
}));
vi.mock("../features/topics/processTopicsExecution", () => ({
  processTopicUpdateExecution: mocks.update,
  processTopicRuleRefit: mocks.refit,
}));

import { topicsUpdateQueueProcessor } from "./topicsQueue";
import {
  abortTopicsUpdatesForShutdown,
  resetTopicsUpdateShutdown,
  TopicsUpdateShutdownError,
} from "../features/topics/inFlightUpdates";

type UpdateJob = Parameters<typeof topicsUpdateQueueProcessor>[0];
const updateJob = {
  id: "job-update",
  data: {
    name: "topics",
    payload: { projectId: "project", executionId: "execution" },
  },
} as unknown as UpdateJob;
const refitJob = {
  id: "job-refit",
  attemptsMade: 0,
  opts: { attempts: 2 },
  token: "lock-token",
  moveToDelayed: vi.fn().mockResolvedValue(undefined),
  data: {
    name: "topics-rule-refit",
    payload: { projectId: "project", runId: "run" },
  },
} as unknown as UpdateJob;

beforeEach(() => {
  vi.resetAllMocks();
});

afterEach(() => {
  resetTopicsUpdateShutdown();
});

describe("Topics update queue", () => {
  it("routes snapshot fits and rule refits to their own handlers", async () => {
    await topicsUpdateQueueProcessor(updateJob);
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
      projectId: "project",
      executionId: "execution",
    });
    expect(mocks.refit).not.toHaveBeenCalled();
    await topicsUpdateQueueProcessor(refitJob);
    expect(mocks.refit).toHaveBeenCalledExactlyOnceWith(
      {
        projectId: "project",
        runId: "run",
      },
      {
        signal: expect.any(AbortSignal),
        attempt: 0,
        maxAttempts: 2,
      },
    );
    expect(mocks.update).toHaveBeenCalledOnce();
  });

  it("re-queues a rule refit via DelayedError when aborted by worker shutdown", async () => {
    const moveToDelayed = vi.fn().mockResolvedValue(undefined);
    const job = {
      ...refitJob,
      token: "lock-token",
      moveToDelayed,
    } as unknown as UpdateJob;
    mocks.refit.mockImplementationOnce(
      async (
        _payload: unknown,
        options?: { signal?: AbortSignal },
      ): Promise<void> => {
        await new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () =>
            reject(new TopicsUpdateShutdownError()),
          );
        });
      },
    );

    const run = topicsUpdateQueueProcessor(job);
    await new Promise((resolve) => setTimeout(resolve, 10));
    abortTopicsUpdatesForShutdown();

    await expect(run).rejects.toBeInstanceOf(DelayedError);
    expect(moveToDelayed).toHaveBeenCalledWith(
      expect.any(Number),
      "lock-token",
    );
  });
});
