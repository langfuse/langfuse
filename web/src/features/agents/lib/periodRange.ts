import {
  toAbsoluteTimeRange,
  type AbsoluteTimeRange,
  type TimeRange,
} from "@/src/utils/date-range-utils";
import { agentActivityInterval } from "./agentQueries";

/** @internal */
export const MAX_LEAD_MS = 5 * 60_000;
const shared = new Map<string, AbsoluteTimeRange>();

/**
 * A relative period's bounds, shared by every visit until their end falls
 * behind now. Reads key on the bounds, so a return visit finds its reads cached
 * and refreshes them in place. The end leads now by a sixtieth of the period,
 * five minutes at most, so a read inside that lead still covers now. It stays
 * inside the current chart interval, so no chart draws one that has not started.
 */
export function resolvePeriodRange(
  period: string,
  timeRange: TimeRange,
): AbsoluteTimeRange | null {
  if ("from" in timeRange) return timeRange;
  const now = Date.now();
  for (const [key, range] of shared)
    if (range.to.getTime() < now) shared.delete(key);
  const current = shared.get(period);
  if (current) return current;
  const range = toAbsoluteTimeRange(timeRange);
  if (!range) return null;
  const end = range.to.getTime();
  const interval = agentActivityInterval(range).milliseconds;
  const lead = Math.min(
    MAX_LEAD_MS,
    (end - range.from.getTime()) / 60,
    interval - 1 - (end % interval),
  );
  const led = {
    from: new Date(range.from.getTime() + lead),
    to: new Date(end + lead),
  };
  shared.set(period, led);
  return led;
}
