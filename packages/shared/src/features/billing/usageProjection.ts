import { type CloudConfigSchema } from "../../interfaces/cloudConfigSchema";
import { hasPaidBillingState } from "../../interfaces/billingProvider";
import { isCloudPlan, type Plan } from "../entitlements/plans";

export const BILLING_PROJECTION_MIN_ELAPSED_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const USAGE_PRICE_USD_PER_100K_UNITS = 8;
export const INCLUDED_UNITS_HOBBY_PLAN = 50_000;
export const INCLUDED_UNITS_PAID_PLAN = 100_000;
/** Upper bound of the flat $8 / 100k tier; volume discounts apply above this. */
export const FLAT_USAGE_TIER_MAX_UNITS = 10_000_000;

export type BillingPeriodProjection = {
  projectedUnits: number;
  projectedUsageUsd: number;
};

/**
 * Included monthly billable units for a plan's list-price usage calculation.
 */
export const includedUnitsForPlan = (plan: Plan | string): number =>
  plan === "cloud:hobby" ? INCLUDED_UNITS_HOBBY_PLAN : INCLUDED_UNITS_PAID_PLAN;

/**
 * Usage charge in USD for `units` in a billing cycle: list price per 100k
 * units above the plan's included units. Estimate only; the invoice also
 * carries the plan fee, credits and tax.
 */
export const usageOverageUsd = (units: number, includedUnits: number): number =>
  (Math.max(0, units - includedUnits) / 100_000) *
  USAGE_PRICE_USD_PER_100K_UNITS;

/**
 * Projects end-of-period billable units and list-price usage overage from
 * current cycle usage and the trailing 24-hour ingestion rate.
 *
 * Returns null during the first 24 hours of a billing period, when there is no
 * usage yet, or when the period bounds are invalid.
 */
export function projectBillingPeriodUsage({
  cycleUnitsSoFar,
  last24hUnits,
  periodStart,
  periodEnd,
  now,
  includedUnits,
}: {
  cycleUnitsSoFar: number;
  last24hUnits: number;
  periodStart: Date;
  periodEnd: Date;
  now: Date;
  includedUnits: number;
}): BillingPeriodProjection | null {
  const startMs = periodStart.getTime();
  const endMs = periodEnd.getTime();
  const nowMs = now.getTime();

  if (endMs <= startMs) return null;
  if (nowMs - startMs < BILLING_PROJECTION_MIN_ELAPSED_MS) return null;
  if (cycleUnitsSoFar <= 0 && last24hUnits <= 0) return null;

  const remainingCycleDays = Math.max(0, endMs - nowMs) / DAY_MS;
  const projectedUnits = Math.round(
    Math.max(0, cycleUnitsSoFar) +
      Math.max(0, last24hUnits) * remainingCycleDays,
  );
  if (projectedUnits <= 0) return null;

  return {
    projectedUnits,
    projectedUsageUsd: usageOverageUsd(projectedUnits, includedUnits),
  };
}

/**
 * Returns `{ includeUsd: boolean }` when the billing-period projection should
 * be shown on the Billing settings page, or `null` when it should be hidden.
 *
 * Paid self-serve cloud orgs (non-legacy Stripe or CHB, no manual plan
 * override) show ≈$ and units; manual-plan orgs (AWS Marketplace / committed
 * contracts) show units only.
 */
export function resolveBillingProjectionVisibility({
  isCloud,
  isFlagEnabled,
  plan,
  cloudConfig,
}: {
  isCloud: boolean;
  isFlagEnabled: boolean;
  plan: Plan;
  cloudConfig: CloudConfigSchema | null | undefined;
}): { includeUsd: boolean } | null {
  if (
    !isCloud ||
    !isFlagEnabled ||
    !isCloudPlan(plan) ||
    plan === "cloud:hobby" ||
    plan === "cloud:enterprise-trial" ||
    !hasPaidBillingState({ cloudConfig }) ||
    cloudConfig?.stripe?.isLegacySubscription
  ) {
    return null;
  }
  return { includeUsd: !cloudConfig?.plan };
}
