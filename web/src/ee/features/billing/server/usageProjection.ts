import { type PrismaClient } from "@langfuse/shared/src/db";
import {
  BILLING_PROJECTION_MIN_ELAPSED_MS,
  FLAT_USAGE_TIER_MAX_UNITS,
  includedUnitsForPlan,
  parseDbOrg,
  projectBillingPeriodUsage,
  resolveBillingProjectionVisibility,
} from "@langfuse/shared";
import {
  BILLING_SETTLE_MS,
  getBillableUnitCountForProjectInRange,
  getOrganizationPlanServerSide,
} from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";
import { isCloudBillingEnabled } from "../utils/isCloudBillingEnabled";

const DAY_MS = 24 * 60 * 60 * 1000;

export type BillingUsageProjection = {
  projectedUnits: number;
  /** List-price usage overage in USD, or null for manual-plan orgs (AWS Marketplace / committed contracts). */
  projectedUsageUsd: number | null;
};

/**
 * Computes the projected end-of-period usage for an organization's Billing
 * settings page from the trailing 24-hour billable_events ingestion rate.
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

  if (!isCloud || !isFlagEnabled || !billingPeriod) return null;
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
  const visibility = resolveBillingProjectionVisibility({
    isCloud,
    isFlagEnabled,
    plan,
    cloudConfig: parsedOrg.cloudConfig,
  });
  if (!visibility) return null;

  const rollingTo = new Date(now.getTime() - BILLING_SETTLE_MS);
  const rollingFrom = new Date(rollingTo.getTime() - DAY_MS);

  const projectCounts = await Promise.all(
    org.projects.map((project) =>
      getBillableUnitCountForProjectInRange({
        projectId: project.id,
        from: rollingFrom,
        to: rollingTo,
      }),
    ),
  );
  const last24hUnits = projectCounts.reduce((sum, count) => sum + count, 0);

  const projection = projectBillingPeriodUsage({
    cycleUnitsSoFar: usageCount,
    last24hUnits,
    periodStart: billingPeriod.start,
    periodEnd: billingPeriod.end,
    now,
    includedUnits: includedUnitsForPlan(plan),
  });
  if (!projection) return null;

  return {
    projectedUnits: projection.projectedUnits,
    projectedUsageUsd:
      visibility.includeUsd &&
      projection.projectedUnits <= FLAT_USAGE_TIER_MAX_UNITS
        ? projection.projectedUsageUsd
        : null,
  };
}
