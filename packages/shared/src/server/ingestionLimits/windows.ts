import type {
  IngestionLimitIntervalType,
  IngestionLimitMetricType,
  IngestionLimitWindow,
} from "./types";

const ONE_DAY_SECONDS = 86_400;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Computes the UTC calendar window for a given ingestion limit interval.
 *
 * - DAILY: `YYYY-MM-DD`, resets at next UTC midnight.
 * - WEEKLY: ISO-8601 week `YYYY-Www` (Monday 00:00 UTC to next Monday 00:00 UTC).
 * - MONTHLY: `YYYY-MM`, resets at 1st of next UTC month 00:00 UTC.
 */
export function getIngestionLimitWindow(
  interval: IngestionLimitIntervalType,
  now: Date = new Date(),
): IngestionLimitWindow {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();

  let windowKey: string;
  let windowEndMs: number;

  switch (interval) {
    case "DAILY": {
      windowKey = `${year}-${pad2(month + 1)}-${pad2(day)}`;
      windowEndMs = Date.UTC(year, month, day + 1, 0, 0, 0, 0);
      break;
    }
    case "WEEKLY": {
      // ISO-8601 week: Monday = 0 ... Sunday = 6
      const utcDay = (now.getUTCDay() + 6) % 7;
      const mondayMs = Date.UTC(year, month, day - utcDay, 0, 0, 0, 0);
      windowEndMs = mondayMs + 7 * ONE_DAY_SECONDS * 1000;

      // ISO week-year is the UTC year of the Thursday in the same week.
      const thursday = new Date(mondayMs + 3 * ONE_DAY_SECONDS * 1000);
      const isoYear = thursday.getUTCFullYear();
      const jan4 = new Date(Date.UTC(isoYear, 0, 4, 0, 0, 0, 0));
      const jan4Day = (jan4.getUTCDay() + 6) % 7;
      const week1MondayMs =
        Date.UTC(isoYear, 0, 4, 0, 0, 0, 0) -
        jan4Day * ONE_DAY_SECONDS * 1000;
      const isoWeek =
        Math.floor((mondayMs - week1MondayMs) / (7 * ONE_DAY_SECONDS * 1000)) +
        1;
      windowKey = `${isoYear}-W${pad2(isoWeek)}`;
      break;
    }
    case "MONTHLY": {
      windowKey = `${year}-${pad2(month + 1)}`;
      windowEndMs = Date.UTC(year, month + 1, 1, 0, 0, 0, 0);
      break;
    }
  }

  const windowEndEpochSeconds = Math.floor(windowEndMs / 1000);
  const expireAtEpochSeconds = windowEndEpochSeconds + ONE_DAY_SECONDS;
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((windowEndMs - now.getTime()) / 1000),
  );

  return {
    windowKey,
    windowEndEpochSeconds,
    expireAtEpochSeconds,
    retryAfterSeconds,
    resetsAtIso: new Date(windowEndMs).toISOString(),
  };
}

/**
 * Builds Redis keys for an active ingestion limit window, hash-tagged on
 * `{orgId}` so all keys for an organization stay on one Redis Cluster slot.
 */
export function buildIngestionLimitKeys(params: {
  orgId: string;
  projectId: string | null;
  metric: IngestionLimitMetricType;
  interval: IngestionLimitIntervalType;
  windowKey: string;
}): { unitsKey: string; tracesKey: string } {
  const scope = params.projectId ? `project:${params.projectId}` : "org";
  const metric = params.metric.toLowerCase();
  const interval = params.interval.toLowerCase();
  const base = `ingestion-limit:{${params.orgId}}:${scope}:${metric}:${interval}:${params.windowKey}`;

  return {
    unitsKey: `${base}:units`,
    tracesKey: `${base}:traces`,
  };
}
