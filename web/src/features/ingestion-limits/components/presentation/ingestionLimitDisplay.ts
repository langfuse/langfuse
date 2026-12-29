export type IngestionLimitInterval = "DAILY" | "WEEKLY" | "MONTHLY";

export type IngestionLimitView = {
  id: string;
  interval: IngestionLimitInterval;
  currentUnits: number;
  limitValue: number;
  resetsAtIso: string | null;
  enforcedByOrg: boolean;
};

export type ProjectIngestionLimitView = IngestionLimitView & {
  projectId: string;
  projectName: string;
};

export const INGESTION_LIMIT_INTERVALS: readonly IngestionLimitInterval[] = [
  "DAILY",
  "WEEKLY",
  "MONTHLY",
];

export const INTERVAL_LABELS: Record<IngestionLimitInterval, string> = {
  DAILY: "Daily",
  WEEKLY: "Weekly",
  MONTHLY: "Monthly",
};

export const INGESTION_LIMITS_DOCS_URL =
  "https://langfuse.com/docs/administration/ingestion-limits";

const NEAR_LIMIT_PERCENT = 80;

export function formatUnits(units: number): string {
  return units.toLocaleString("en-US");
}

/** Reset time in UTC, without the zone: callers label it once. */
export function formatResetTime(iso: string | null): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  }).format(new Date(iso));
}

export function getUsagePercent(
  limit: Pick<IngestionLimitView, "currentUnits" | "limitValue">,
): number {
  if (limit.currentUnits >= limit.limitValue) return 100;
  // Rounding down keeps 100% reserved for limits that reject ingestion.
  return Math.floor((limit.currentUnits / limit.limitValue) * 100);
}

export function getLimitStatus(
  limit: Pick<IngestionLimitView, "currentUnits" | "limitValue">,
): "ok" | "near" | "blocked" {
  if (limit.currentUnits >= limit.limitValue) return "blocked";
  if (getUsagePercent(limit) >= NEAR_LIMIT_PERCENT) return "near";
  return "ok";
}
