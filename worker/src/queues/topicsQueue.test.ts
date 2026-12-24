import { DelayedError } from "bullmq";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  refit: vi.fn(),
  window: vi.fn(),
}));
vi.mock("@langfuse/shared/src/server", () => ({
  QueueJobs: { Topics: "topics", TopicsRuleRefit: "topics-rule-refit" },
}));
vi.mock("../features/topics/processTopicsExecution", () => ({
  processTopicUpdateExecution: mocks.update,
  processTopicRuleRefit: mocks.refit,
}));

vi.mock("../features/topics/windowAssignment", () => ({
  processTopicWindowAssignment: mocks.window,
}));

import {
  topicsUpdateQueueProcessor,
  topicsWindowAssignmentQueueProcessor,
} from "./topicsQueue";

type UpdateJob = Parameters<typeof topicsUpdateQueueProcessor>[0];
const updateJob = {
  data: {
    name: "topics",
    payload: { projectId: "project", executionId: "execution" },
  },
} as unknown as UpdateJob;
const refitJob = {
  data: {
    name: "topics-rule-refit",
    payload: { projectId: "project", runId: "run" },
  },
} as unknown as UpdateJob;

beforeEach(() => {
  vi.resetAllMocks();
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
    expect(mocks.refit).toHaveBeenCalledExactlyOnceWith({
      projectId: "project",
      runId: "run",
    });
    expect(mocks.update).toHaveBeenCalledOnce();
  });

  it("delays the job of a refit interrupted by shutdown so it runs again", async () => {
    mocks.refit.mockResolvedValue("interrupted");
    const moveToDelayed = vi.fn();
    await expect(
      topicsUpdateQueueProcessor({
        ...refitJob,
        token: "token",
        moveToDelayed,
      } as unknown as UpdateJob),
    ).rejects.toBeInstanceOf(DelayedError);
    expect(moveToDelayed).toHaveBeenCalledExactlyOnceWith(
      expect.any(Number),
      "token",
    );
  });

  it("delays a window assignment interrupted by shutdown so another worker resumes it", async () => {
    mocks.window.mockResolvedValue("interrupted");
    const moveToDelayed = vi.fn();
    await expect(
      topicsWindowAssignmentQueueProcessor({
        data: {
          name: "topics-window-assignment",
          payload: { projectId: "project", runId: "run" },
        },
        token: "token",
        moveToDelayed,
      } as unknown as Parameters<
        typeof topicsWindowAssignmentQueueProcessor
      >[0]),
    ).rejects.toBeInstanceOf(DelayedError);
    expect(moveToDelayed).toHaveBeenCalledExactlyOnceWith(
      expect.any(Number),
      "token",
    );
  });
});
