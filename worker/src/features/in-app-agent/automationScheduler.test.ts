import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findAutomations: vi.fn(),
  findRuns: vi.fn(),
  enqueue: vi.fn(),
  transaction: vi.fn(),
  reconcile: vi.fn(),
  record: vi.fn(),
  heartbeat: vi.fn(),
  budget: vi.fn(),
  claim: vi.fn(),
}));

vi.mock("@langfuse/shared/src/db", () => ({
  prisma: {
    haloAutomation: { findMany: mocks.findAutomations },
    haloAutomationRun: {
      findMany: mocks.findRuns,
    },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@langfuse/shared/src/server", () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
  InAppAgentRunQueue: { getInstance: () => ({ add: mocks.enqueue }) },
  QueueJobs: { InAppAgentRunJob: "InAppAgentRunJob" },
}));
vi.mock("@langfuse/shared/in-app-agent/server/automationExecution", () => ({
  lockHaloAutomationProject: vi.fn(),
  reconcileHaloAutomationRuns: mocks.reconcile,
  prepareHaloAutomationRun: mocks.claim,
  cancelHaloAutomationRuns: vi.fn(),
}));
vi.mock("@langfuse/shared/in-app-agent/server/automationOccurrences", () => ({
  HALO_AUTOMATION_SWEEP_INTERVAL_MS: 15_000,
  recordHaloAutomationOccurrences: mocks.record,
}));
vi.mock("@langfuse/shared/in-app-agent/server/automationReadiness", () => ({
  HALO_AUTOMATION_HEARTBEAT_INTERVAL_MS: 15_000,
  heartbeatHaloAutomationScheduler: mocks.heartbeat,
}));
vi.mock("@langfuse/shared/in-app-agent/server/automationBudget", () => ({
  checkHaloAutomationBudget: mocks.budget,
}));

import { HaloAutomationScheduler } from "./automationScheduler";

describe("Halo automation scheduler", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it("reconciles each project once even if occurrence evaluation fails", async () => {
    vi.useFakeTimers();
    const automations = [
      { id: "a", projectId: "project" },
      { id: "b", projectId: "project" },
    ];
    const tx = {
      haloAutomation: {
        findFirst: vi.fn(({ where }) =>
          Promise.resolve({
            id: where.id,
            projectId: "project",
            project: { deletedAt: null },
          }),
        ),
      },
    };
    mocks.findAutomations.mockImplementation(async ({ select, where }) => {
      if (select.id) return where.id.gt ? [] : automations;
      return where.projectId.gt ? [] : [{ projectId: "project" }];
    });
    mocks.findRuns.mockResolvedValue([]);
    mocks.transaction.mockImplementation((fn) => fn(tx));
    mocks.reconcile.mockResolvedValue(undefined);
    mocks.record.mockRejectedValueOnce(new Error("invalid schedule"));
    mocks.heartbeat.mockResolvedValue(undefined);

    const scheduler = new HaloAutomationScheduler();
    scheduler.start();
    await vi.advanceTimersByTimeAsync(15_000);
    scheduler.stop();
    await scheduler.drain(5_000);

    expect(mocks.reconcile).toHaveBeenCalledOnce();
    expect(mocks.reconcile).toHaveBeenCalledWith(
      tx,
      "project",
      expect.any(Date),
    );
    expect(mocks.record).toHaveBeenCalledTimes(2);
  });

  it("re-enqueues a linked occurrence without creating another agent run", async () => {
    vi.useFakeTimers();
    mocks.findAutomations.mockResolvedValue([]);
    mocks.findRuns
      .mockResolvedValueOnce([
        {
          id: "run",
          agentRunId: "run",
          automation: { projectId: "project" },
        },
      ])
      .mockResolvedValueOnce([]);
    mocks.heartbeat.mockResolvedValue(undefined);

    const scheduler = new HaloAutomationScheduler();
    scheduler.start();
    await vi.advanceTimersByTimeAsync(15_000);
    scheduler.stop();
    await scheduler.drain(5_000);

    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.enqueue).toHaveBeenCalledWith(
      "InAppAgentRunJob",
      expect.objectContaining({
        payload: { projectId: "project", runId: "run" },
      }),
      { jobId: "run" },
    );
  });

  it.each([
    {
      kind: "scheduled",
      scheduledAt: new Date("2026-01-01T00:00:00Z"),
      outcome: {},
    },
    {
      kind: "manual",
      scheduledAt: null,
      outcome: { status: "SKIPPED", finishedAt: expect.any(Date) },
    },
  ])(
    "handles an over-budget $kind run without claiming it",
    async ({ scheduledAt, outcome }) => {
      vi.useFakeTimers();
      const updateMany = vi.fn();
      const tx = { haloAutomationRun: { updateMany } };
      mocks.findAutomations.mockResolvedValue([]);
      mocks.findRuns
        .mockResolvedValueOnce([
          { id: "run", scheduledAt, automation: { projectId: "project" } },
        ])
        .mockResolvedValueOnce([]);
      mocks.transaction.mockImplementation((fn) => fn(tx));
      mocks.budget.mockResolvedValue("ORG_DAILY_BUDGET_EXHAUSTED");
      mocks.heartbeat.mockResolvedValue(undefined);
      const scheduler = new HaloAutomationScheduler();
      scheduler.start();
      await vi.advanceTimersByTimeAsync(15_000);
      scheduler.stop();
      await scheduler.drain(5_000);

      expect(updateMany).toHaveBeenCalledWith({
        where: {
          id: "run",
          agentRunId: null,
          status: { in: ["QUEUED", "RESERVED"] },
        },
        data: { reason: "ORG_DAILY_BUDGET_EXHAUSTED", ...outcome },
      });
      expect(mocks.claim).not.toHaveBeenCalled();
    },
  );
});
