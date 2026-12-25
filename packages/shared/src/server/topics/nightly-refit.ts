import { createHash } from "node:crypto";
import { env } from "../../env";

const DAY_MS = 86_400_000;
// Projects refit at a stable offset within this many minutes after the hour.
const REFIT_SPREAD_MINUTES = 30;
// 04:00 UTC is early morning in Europe and late evening in the Americas.
const DEFAULT_REFIT_HOUR_UTC = 4;
// Langfuse Cloud sets the refit hour on its workers only, so web falls back to
// these to show when each region refits. Keep them equal to those settings.
const CLOUD_REGION_REFIT_HOURS_UTC = new Map([
  ["EU", 4],
  ["US", 9],
  ["JP", 19],
]);

function nightlyRefitHourUtc(): number {
  return (
    env.LANGFUSE_TOPICS_NIGHTLY_REFIT_HOUR_UTC ??
    CLOUD_REGION_REFIT_HOURS_UTC.get(
      env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION ?? "",
    ) ??
    DEFAULT_REFIT_HOUR_UTC
  );
}

/**
 * The latest daily refit time at or before `now`: the refit hour (configured,
 * else the cloud region's, else 04:00 UTC) plus a stable per-project offset
 * within the spread window, so projects in one deployment do not all refit at
 * the same moment.
 */
export function nightlyRefitSlot(
  projectId: string,
  now: Date,
  hourUtc: number = nightlyRefitHourUtc(),
): Date {
  const offsetMinutes =
    createHash("sha256").update(projectId).digest().readUInt32BE(0) %
    REFIT_SPREAD_MINUTES;
  let slot =
    Math.floor(now.getTime() / DAY_MS) * DAY_MS +
    hourUtc * 3_600_000 +
    offsetMinutes * 60_000;
  while (slot > now.getTime()) slot -= DAY_MS;
  return new Date(slot);
}
