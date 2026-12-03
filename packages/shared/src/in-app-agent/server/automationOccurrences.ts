import type { HaloAutomation, Prisma } from "../../db";
import {
  automationOccurrences,
  parseAutomationTriggers,
} from "./automationSchedule";

export const HALO_AUTOMATION_START_WINDOW_MS = 5 * 60_000;
export const HALO_AUTOMATION_SWEEP_INTERVAL_MS = 15_000;

export async function recordHaloAutomationOccurrences(
  tx: Prisma.TransactionClient,
  automation: HaloAutomation,
  through: Date,
) {
  if (
    automation.deletedAt ||
    automation.pausedAt ||
    through <= automation.evaluatedThrough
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
      evaluatedThrough: automation.evaluatedThrough,
      updatedAt: automation.updatedAt,
    },
    data: { evaluatedThrough: through },
  });
  if (advanced.count === 0) return false;

  const rows = [];
  const unavailableThrough =
    through.getTime() - HALO_AUTOMATION_START_WINDOW_MS;
  const schedule = parseAutomationTriggers(
    automation.triggers,
    automation.timeZone,
  );
  for (const occurrence of automationOccurrences(
    schedule,
    automation.evaluatedThrough,
    through,
  )) {
    const { scheduledAt } = occurrence;
    const reason = (() => {
      if (!scheduledAt) return "DAYLIGHT_SAVING_TIME";
      if (scheduledAt.getTime() <= unavailableThrough)
        return "SCHEDULER_UNAVAILABLE";
      return null;
    })();
    rows.push({
      ...occurrence,
      automationId: automation.id,
      occurrenceKey:
        scheduledAt?.toISOString() ??
        `${occurrence.timeZone}:${occurrence.intendedLocalTime}`,
      instruction: automation.instruction,
      capabilities: automation.capabilities,
      requestedDurationSeconds: automation.maxDurationSeconds,
      status: reason ? "SKIPPED" : "QUEUED",
      reason,
      finishedAt: reason ? through : null,
    });
    if (rows.length === 500) {
      await tx.haloAutomationRun.createMany({
        data: rows,
        skipDuplicates: true,
      });
      rows.length = 0;
    }
  }
  if (rows.length > 0) {
    await tx.haloAutomationRun.createMany({ data: rows, skipDuplicates: true });
  }
  return true;
}
