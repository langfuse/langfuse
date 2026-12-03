import { describe, expect, it, vi } from "vitest";
import type { HaloAutomation, Prisma } from "../../db";
import { recordHaloAutomationOccurrences } from "./automationOccurrences";

describe("recordHaloAutomationOccurrences", () => {
  const automation = {
    id: "automation",
    projectId: "project",
    creatorId: "creator",
    cron: "0 9 * * *",
    timeZone: "UTC",
    instruction: "Summarize project activity",
    maxDurationSeconds: 60,
    capabilities: [],
    pausedAt: null,
    deletedAt: null,
    createdAt: new Date("2026-12-01T08:00:00Z"),
    updatedAt: new Date("2026-12-02T08:59:50Z"),
    evaluatedThrough: new Date("2026-12-02T08:59:50Z"),
  } satisfies HaloAutomation;

  it.each([
    ["2026-12-02T09:00:20Z", "QUEUED", null],
    ["2026-12-02T09:05:00Z", "SKIPPED", "SCHEDULER_UNAVAILABLE"],
  ])(
    "recovers or skips an unrecorded tick when the scheduler sweeps at %s",
    async (sweepTime, status, reason) => {
      const createMany = vi.fn();
      const tx = {
        haloAutomation: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        haloAutomationRun: { createMany },
      } as unknown as Prisma.TransactionClient;

      await recordHaloAutomationOccurrences(
        tx,
        automation,
        new Date(sweepTime),
      );

      expect(createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            status,
            reason,
            scheduledAt: new Date("2026-12-02T09:00:00Z"),
            instruction: automation.instruction,
          }),
        ],
        skipDuplicates: true,
      });
    },
  );
});
