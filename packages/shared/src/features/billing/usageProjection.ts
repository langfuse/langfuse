import { type CloudConfigSchema } from "../../interfaces/cloudConfigSchema";
import { hasPaidBillingState } from "../../interfaces/billingProvider";
import { isCloudPlan, type Plan } from "../entitlements/plans";

export const BILLING_PROJECTION_MIN_ELAPSED_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const USAGE_PRICE_USD_PER_100K_UNITS = 8;
export const INCLUDED_UNITS_HOBBY_PLAN = 50_000;
export const INCLUDED_UNITS_PAID_PLAN = 100_000;

export type BillingProjectionVisibility = "full" | "units-only" | "hidden";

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
 * Decides whether and how the billing-period projection is shown on the
 * organization Billing settings page.
 *
 * - Shown only on Langfuse Cloud when the feature flag is enabled.
 * - Hidden for free/hobby and enterprise-trial orgs, and orgs without paid
 *   billing state.
 * - Self-serve paid orgs (active Stripe subscription or CHB attached plan
 *   without a manual plan override) see both projected USD and units ("full").
 * - Orgs with a manual plan override (AWS Marketplace or committed contracts)
 *   see projected units only ("units-only"), since list-price USD does not
 *   apply.
 */
export function getBillingProjectionVisibility({
  isCloud,
  isFlagEnabled,
  plan,
  cloudConfig,
}: {
  isCloud: boolean;
  isFlagEnabled: boolean;
  plan: Plan;
  cloudConfig: CloudConfigSchema | null | undefined;
}): BillingProjectionVisibility {
  if (!isCloud || !isFlagEnabled) return "hidden";
  if (!isCloudPlan(plan)) return "hidden";
  if (plan === "cloud:hobby" || plan === "cloud:enterprise-trial") {
    return "hidden";
  }
  if (!hasPaidBillingState({ cloudConfig })) return "hidden";
  if (cloudConfig?.plan) return "units-only";
  return "full";
}
