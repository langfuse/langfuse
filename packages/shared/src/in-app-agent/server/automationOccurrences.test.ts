import { describe, expect, it, vi } from "vitest";
import type { HaloAutomation, Prisma } from "../../db";
import { recordHaloAutomationOccurrences } from "./automationOccurrences";
import { parseAutomationTriggers } from "./automationSchedule";

describe("recordHaloAutomationOccurrences", () => {
  const automation = {
    id: "automation",
    projectId: "project",
    creatorId: "creator",
    triggers: ["0 9 * * *"],
    timeZone: "UTC",
    name: "Project activity summary",
    instruction: "Summarize project activity",
    maxDurationSeconds: 60,
    capabilities: [],
    pausedAt: null,
    deletedAt: null,
    createdAt: new Date("2026-12-01T08:00:00Z"),
    updatedAt: new Date("2026-12-02T08:59:50Z"),
    evaluatedThrough: new Date("2026-12-02T08:59:50Z"),
  } satisfies HaloAutomation;

  it("enforces minimum spacing across triggers", () => {
    expect(() =>
      parseAutomationTriggers(["0 9 * * *", "0 10 * * *"], "UTC"),
    ).toThrow("An automation can run at most once every six hours.");
  });

  it("records different trigger times and deduplicates overlapping triggers", async () => {
    const createMany = vi.fn();
    const tx = {
      haloAutomation: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      haloAutomationRun: { createMany },
    } as unknown as Prisma.TransactionClient;

    await recordHaloAutomationOccurrences(
      tx,
      { ...automation, triggers: ["0 9 * * *", "0 9,17 * * *"] },
      new Date("2026-12-02T17:02:00Z"),
    );

    expect(createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ occurrenceKey: "2026-12-02T09:00:00.000Z" }),
        expect.objectContaining({ occurrenceKey: "2026-12-02T17:00:00.000Z" }),
      ],
      skipDuplicates: true,
    });
  });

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
