import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findAutomations: vi.fn(),
  findRuns: vi.fn(),
  transaction: vi.fn(),
  reconcile: vi.fn(),
  record: vi.fn(),
  heartbeat: vi.fn(),
}));

vi.mock("@langfuse/shared/src/db", () => ({
  prisma: {
    haloAutomation: { findMany: mocks.findAutomations },
    haloAutomationRun: { findMany: mocks.findRuns },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@langfuse/shared/src/server", () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));
vi.mock("@langfuse/shared/in-app-agent/server/automationExecution", () => ({
  lockHaloAutomationProject: vi.fn(),
  reconcileHaloAutomationRuns: mocks.reconcile,
  claimHaloAutomationRun: vi.fn(),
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
vi.mock("./executeHaloAutomation", () => ({ executeHaloAutomation: vi.fn() }));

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
});
