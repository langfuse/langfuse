import { type PrismaClient } from "@langfuse/shared/src/db";
import {
  BILLING_PROJECTION_MIN_ELAPSED_MS,
  getBillingProjectionVisibility,
  includedUnitsForPlan,
  parseDbOrg,
  projectBillingPeriodUsage,
  type Plan,
} from "@langfuse/shared";
import {
  BILLING_SETTLE_MS,
  getBillableUnitCountsByProjectAndBucket,
  getOrganizationPlanServerSide,
} from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";
import { isCloudBillingEnabled } from "../utils/isCloudBillingEnabled";
import {
  type CloudPlan,
  pricingPlans,
} from "@/src/ee/features/billing/constants/pricingPlans";

const DAY_MS = 24 * 60 * 60 * 1000;

export type BillingUsageProjection = {
  projectedUnits: number;
  /** List-price usage overage in USD, or null when only units should be shown (e.g. AWS Marketplace / committed contracts). */
  projectedUsageUsd: number | null;
};

function resolveIncludedUnits(plan: Plan): number {
  const planConfig = pricingPlans[plan as CloudPlan];
  if (planConfig && typeof planConfig.limits.units === "number") {
    return planConfig.limits.units;
  }
  return includedUnitsForPlan(plan);
}

/**
 * Computes the projected end-of-period usage for an organization's Billing
 * settings page from the trailing 24-hour billable_events ingestion rate.
 * Returns null when the feature flag is off, the org is ineligible, the period
 * is less than 24 hours old, or there is no usage.
 */
export async function getOrgUsageProjection({
  prisma,
  orgId,
  usageCount,
  billingPeriod,
  now = new Date(),
}: {
  prisma: PrismaClient;
  orgId: string;
  usageCount: number;
  billingPeriod: { start: Date; end: Date } | null;
  now?: Date;
}): Promise<BillingUsageProjection | null> {
  const isCloud = isCloudBillingEnabled();
  const isFlagEnabled =
    env.LANGFUSE_CLOUD_BILLING_PROJECTION_ENABLED === "true";

  if (!isCloud || !isFlagEnabled || !billingPeriod) {
    return null;
  }

  if (
    now.getTime() - billingPeriod.start.getTime() <
    BILLING_PROJECTION_MIN_ELAPSED_MS
  ) {
    return null;
  }

  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    include: {
      projects: {
        where: { deletedAt: null },
        select: { id: true },
      },
    },
  });
  if (!org) return null;

  const parsedOrg = parseDbOrg(org);
  const plan = getOrganizationPlanServerSide(
    parsedOrg.cloudConfig ?? undefined,
  );
  const visibility = getBillingProjectionVisibility({
    isCloud,
    isFlagEnabled,
    plan,
    cloudConfig: parsedOrg.cloudConfig,
  });

  if (visibility === "hidden") return null;

  const projectIds = org.projects.map((p) => p.id);
  const rollingTo = new Date(now.getTime() - BILLING_SETTLE_MS);
  const rollingFrom = new Date(rollingTo.getTime() - DAY_MS);

  const last24hUnits =
    projectIds.length > 0
      ? (
          await getBillableUnitCountsByProjectAndBucket({
            projectIds,
            from: rollingFrom,
            to: rollingTo,
            granularity: "day",
          })
        ).reduce((sum, row) => sum + row.count, 0)
      : 0;

  const projection = projectBillingPeriodUsage({
    cycleUnitsSoFar: usageCount,
    last24hUnits,
    periodStart: billingPeriod.start,
    periodEnd: billingPeriod.end,
    now,
    includedUnits: resolveIncludedUnits(plan),
  });

  if (!projection) return null;

  return {
    projectedUnits: projection.projectedUnits,
    projectedUsageUsd:
      visibility === "full" ? projection.projectedUsageUsd : null,
  };
}
