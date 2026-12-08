import type { HaloAutomation, HaloAutomationTrigger, Prisma } from "../../db";
import type {
  HaloAutomationRunReason,
  HaloAutomationRunStatus,
} from "../automationRunTypes";
import {
  automationOccurrences,
  compileAutomationTriggers,
} from "./automationSchedule";

export const HALO_AUTOMATION_START_WINDOW_MS = 5 * 60_000;
export const HALO_AUTOMATION_SWEEP_INTERVAL_MS = 15_000;

export async function recordHaloAutomationOccurrences(
  tx: Prisma.TransactionClient,
  automation: HaloAutomation & {
    triggers: Pick<HaloAutomationTrigger, "type" | "cron" | "timeZone">[];
  },
  through: Date,
) {
  if (
    automation.deletedAt ||
    automation.pausedAt ||
    through <= automation.scheduleCursor
  ) {
    return false;
  }

  // Compare-and-swap the cursor before recording occurrences in the same
  // transaction. A lost scheduler cannot leave the cursor ahead of history.
  const advanced = await tx.haloAutomation.updateMany({
    where: {
      id: automation.id,
      deletedAt: null,
      pausedAt: null,
      scheduleCursor: automation.scheduleCursor,
      updatedAt: automation.updatedAt,
    },
    data: { scheduleCursor: through },
  });
  if (advanced.count === 0) return false;

  const schedulesByTimeZone = Map.groupBy(
    automation.triggers.filter((trigger) => trigger.type === "SCHEDULE"),
    (trigger) => trigger.timeZone,
  );

  const pendingRuns: (Prisma.HaloAutomationRunCreateManyInput & {
    status: HaloAutomationRunStatus;
    reason: HaloAutomationRunReason | null;
  })[] = [];
  const startWindowExpiredThrough =
    through.getTime() - HALO_AUTOMATION_START_WINDOW_MS;
  for (const [timeZone, triggers] of schedulesByTimeZone) {
    const schedule = compileAutomationTriggers(
      triggers.map(({ cron }) => cron),
      timeZone,
    );
    for (const occurrence of automationOccurrences(
      schedule,
      automation.scheduleCursor,
      through,
    )) {
      const { scheduledAt } = occurrence;
      const reason = (() => {
        if (!scheduledAt) return "DAYLIGHT_SAVING_TIME";
        if (scheduledAt.getTime() <= startWindowExpiredThrough)
          return "SCHEDULER_UNAVAILABLE";
        return null;
      })();
      pendingRuns.push({
        ...occurrence,
        automationId: automation.id,
        occurrenceKey:
          scheduledAt?.toISOString() ??
          `${occurrence.timeZone}:${occurrence.intendedLocalTime}`,
        instruction: automation.instruction,
        requestedDurationSeconds: automation.maxDurationSeconds,
        status: reason ? "SKIPPED" : "QUEUED",
        reason,
        finishedAt: reason ? through : null,
      });
      if (pendingRuns.length === 500) {
        await tx.haloAutomationRun.createMany({
          data: pendingRuns,
          skipDuplicates: true,
        });
        pendingRuns.length = 0;
      }
    }
  }
  if (pendingRuns.length > 0) {
    await tx.haloAutomationRun.createMany({
      data: pendingRuns,
      skipDuplicates: true,
    });
  }
  return true;
}
