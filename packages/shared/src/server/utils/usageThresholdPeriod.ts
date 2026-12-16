import type { Organization, UsageThresholdAlertPeriod } from "@prisma/client";
import {
  getBillingCycleEnd,
  getBillingCycleStart,
  startOfDayUTC,
} from "./billingCycleHelpers";

const DAY_MS = 24 * 60 * 60 * 1000;

export type UsageThresholdPeriodOrg = Pick<
  Organization,
  "cloudBillingCycleAnchor" | "createdAt"
>;

/**
 * Computes the half-open UTC window `[periodStart, periodEnd)` for a usage
 * threshold alert period. Uses the organization's billing cycle anchor (or
 * `createdAt` fallback) for `BILLING_MONTH` so evaluation never depends on
 * Stripe or another external billing provider.
 */
export function getUsageThresholdPeriodWindow(
  org: UsageThresholdPeriodOrg,
  period: UsageThresholdAlertPeriod,
  referenceDate: Date,
): { periodStart: Date; periodEnd: Date } {
  if (period === "DAY") {
    const periodStart = startOfDayUTC(referenceDate);
    return {
      periodStart,
      periodEnd: new Date(periodStart.getTime() + DAY_MS),
    };
  }

  return {
    periodStart: getBillingCycleStart(org as Organization, referenceDate),
    periodEnd: getBillingCycleEnd(org as Organization, referenceDate),
  };
}

/**
 * Reports whether an alert has already fired during the current period.
 */
export function isUsageThresholdAlertTriggeredInPeriod(
  lastTriggeredPeriodStart: Date | null | undefined,
  currentPeriodStart: Date,
): boolean {
  if (!lastTriggeredPeriodStart) return false;
  return lastTriggeredPeriodStart.getTime() >= currentPeriodStart.getTime();
}
