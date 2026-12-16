import { type PrismaClient } from "@langfuse/shared/src/db";
import { getOrgDailyBillableUnits } from "@/src/features/organization-usage/server/usageBreakdown";

/**
 * CloudFreeTierUsageThresholdJob runs hourly at :35 past the hour, so a cache
 * older than two hours (or written before the current cycle started, or never
 * written) is stale and falls back to a live daily-bucket count.
 *
 * @internal
 */
export const CACHED_CYCLE_USAGE_MAX_AGE_MS = 2 * 60 * 60 * 1000;

const isCachedCycleUsageFresh = (
  org: {
    cloudCurrentCycleUsage: number | null;
    cloudBillingCycleUpdatedAt: Date | null;
  },
  cycleStart: Date,
  now: Date,
): org is {
  cloudCurrentCycleUsage: number;
  cloudBillingCycleUpdatedAt: Date;
} =>
  org.cloudCurrentCycleUsage !== null &&
  org.cloudBillingCycleUpdatedAt !== null &&
  org.cloudBillingCycleUpdatedAt >= cycleStart &&
  now.getTime() - org.cloudBillingCycleUpdatedAt.getTime() <=
    CACHED_CYCLE_USAGE_MAX_AGE_MS;

export const resolveCycleUsageCount = async ({
  prisma,
  org,
  cyclePeriod,
  now,
}: {
  prisma: PrismaClient;
  org: {
    id: string;
    cloudCurrentCycleUsage: number | null;
    cloudBillingCycleUpdatedAt: Date | null;
  };
  cyclePeriod: { start: Date; end: Date };
  now: Date;
}): Promise<number> => {
  if (isCachedCycleUsageFresh(org, cyclePeriod.start, now)) {
    return org.cloudCurrentCycleUsage;
  }

  return getOrgDailyBillableUnits({
    prisma,
    orgId: org.id,
    from: cyclePeriod.start,
    to: cyclePeriod.end,
  });
};
