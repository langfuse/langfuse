export type IngestionLimitIntervalType = "DAILY" | "WEEKLY" | "MONTHLY";
export type IngestionLimitMetricType = "BILLABLE_UNITS";

export type ActiveIngestionLimit = {
  id: string;
  orgId: string;
  projectId: string | null;
  metric: IngestionLimitMetricType;
  interval: IngestionLimitIntervalType;
  limitValue: number;
  enforcedByOrg: boolean;
};

export type IngestionLimitWindow = {
  windowKey: string;
  windowEndEpochSeconds: number;
  expireAtEpochSeconds: number;
  retryAfterSeconds: number;
  resetsAtIso: string;
};

export type BreachedIngestionLimit = {
  limit: ActiveIngestionLimit;
  windowKey: string;
  retryAfterSeconds: number;
  resetsAtIso: string;
};

export type IngestionLimitCheckResult =
  | { allowed: true }
  | {
      allowed: false;
      /** Every reached limit, not only the one clients are told to wait for. */
      breachedLimits: BreachedIngestionLimit[];
      breachedLimit: ActiveIngestionLimit;
      currentUnits: number;
      retryAfterSeconds: number;
      resetsAtIso: string;
    };

export type IngestionLimitUsage = {
  limitId: string;
  currentUnits: number;
  resetsAtIso: string;
};
