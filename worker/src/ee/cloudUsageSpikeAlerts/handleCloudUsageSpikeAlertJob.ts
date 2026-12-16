import { createHash } from "crypto";
import { prisma, Role } from "@langfuse/shared/src/db";
import { hasPaidBillingState, parseDbOrg } from "@langfuse/shared";
import {
  BILLING_SETTLE_MS,
  getBillableEventsLedgerStart,
  getBillableUnitCountsForAllProjectsInRange,
  getBillingCycleEnd,
  getBillingCycleStart,
  getBillableUnitCountsByProjectAndBucket,
  getOrganizationPlanServerSide,
  logger,
  redis,
  sendCloudUsageSpikeAlertEmail,
} from "@langfuse/shared/src/server";
import type { UsageSpikeProjectContributor } from "@langfuse/shared/src/server";
import { env } from "../../env";
import {
  computeBaselineDailyAvg,
  computeUsageSpikeWindows,
  evaluateUsageSpike,
  includedUnitsForPlan,
  SPIKE_FROZEN_BASELINE_MS,
  sumDailyUnitsBetween,
  usageOverageUsd,
  utcDayKey,
  type UsageSpikeState,
} from "./detectUsageSpikes";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOTIFICATION_TTL_SECONDS = 48 * 60 * 60;
const DAILY_CACHE_TTL_SECONDS = 26 * 60 * 60;
const TOP_PROJECTS_LIMIT = 5;

type RedisClient = NonNullable<typeof redis>;

type DailyUsageCache = {
  ledgerStartMs: number | null;
  orgs: Record<string, Record<string, number>>;
};

const stateKey = (orgId: string) => `langfuse:cloud:usage-spike:state:${orgId}`;
const dailyCacheKey = (todayKey: string, projectIds: string[]) => {
  const fingerprint = createHash("sha256")
    .update([...projectIds].sort().join(","))
    .digest("hex")
    .slice(0, 16);
  return `langfuse:cloud:usage-spike:daily:${todayKey}:${fingerprint}`;
};
const notificationKey = (orgId: string, todayKey: string) =>
  `langfuse:cloud:usage-spike-alert:${orgId}:${todayKey}`;

async function getOwnerAndAdminEmails(orgId: string): Promise<string[]> {
  const members = await prisma.organizationMembership.findMany({
    where: {
      orgId,
      role: { in: [Role.OWNER, Role.ADMIN] },
    },
    include: {
      user: {
        select: { email: true },
      },
    },
  });

  return members
    .map((m) => m.user.email)
    .filter((email): email is string => Boolean(email));
}

/**
 * Per-org daily billable units for the last 62 UTC days, built once per day
 * and shared by every hourly run. The baseline, the previous billing cycle and
 * the ledger's first day all come from this one cache.
 */
async function loadDailyUsageCache(
  redisClient: RedisClient,
  todayKey: string,
  cacheFrom: Date,
  todayStart: Date,
  projectToOrgId: Map<string, string>,
  projectIds: string[],
): Promise<DailyUsageCache> {
  const key = dailyCacheKey(todayKey, projectIds);
  const cached = await redisClient.get(key);
  if (cached) {
    return JSON.parse(cached) as DailyUsageCache;
  }

  const [rows, ledgerStart] = await Promise.all([
    getBillableUnitCountsByProjectAndBucket({
      projectIds,
      from: cacheFrom,
      to: todayStart,
      granularity: "day",
    }),
    getBillableEventsLedgerStart(),
  ]);

  const orgs: DailyUsageCache["orgs"] = {};
  for (const row of rows) {
    const orgId = projectToOrgId.get(row.projectId);
    if (!orgId) continue;
    const day = utcDayKey(row.bucket.getTime());
    const orgDays = orgs[orgId] ?? {};
    orgDays[day] = (orgDays[day] ?? 0) + row.count;
    orgs[orgId] = orgDays;
  }

  const cache: DailyUsageCache = {
    ledgerStartMs: ledgerStart ? ledgerStart.getTime() : null,
    orgs,
  };
  await redisClient.set(
    key,
    JSON.stringify(cache),
    "EX",
    DAILY_CACHE_TTL_SECONDS,
  );
  return cache;
}

async function sumOrgUnitsInRange(
  projectIds: string[],
  from: Date,
  to: Date,
): Promise<number> {
  if (projectIds.length === 0 || to.getTime() <= from.getTime()) return 0;
  const rows = await getBillableUnitCountsByProjectAndBucket({
    projectIds,
    from,
    to,
    granularity: "day",
  });
  return rows.reduce((sum, row) => sum + row.count, 0);
}

export async function handleCloudUsageSpikeAlertJob(now: Date = new Date()) {
  const noWork = { checkedOrgs: 0, spikesDetected: 0, emailsSent: 0 };

  if (!env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) {
    logger.debug(
      "[CloudUsageSpikeAlert] Skipping: not a Langfuse Cloud deployment",
    );
    return noWork;
  }
  if (env.LANGFUSE_CLOUD_USAGE_SPIKE_NOTIFICATIONS_ENABLED !== "true") {
    logger.debug(
      "[CloudUsageSpikeAlert] Skipping: LANGFUSE_CLOUD_USAGE_SPIKE_NOTIFICATIONS_ENABLED is not true",
    );
    return noWork;
  }
  if (!redis) {
    logger.warn("[CloudUsageSpikeAlert] Skipping: Redis is not available");
    return noWork;
  }
  const redisClient = redis;

  const windows = computeUsageSpikeWindows(now);
  const rollingToMs = now.getTime() - BILLING_SETTLE_MS;
  const rollingFromMs = rollingToMs - DAY_MS;

  const dbOrgs = await prisma.organization.findMany({
    include: {
      projects: {
        where: { deletedAt: null },
        select: { id: true, name: true },
      },
    },
  });

  const projectToOrgId = new Map<string, string>();
  for (const dbOrg of dbOrgs) {
    for (const project of dbOrg.projects) {
      projectToOrgId.set(project.id, dbOrg.id);
    }
  }

  const eligibleOrgs = dbOrgs.flatMap((dbOrg) => {
    if (dbOrg.projects.length === 0) return [];
    const parsedOrg = parseDbOrg(dbOrg);
    if (!hasPaidBillingState(parsedOrg)) return [];
    if (parsedOrg.cloudConfig?.usageSpikeNotificationsDisabled === true)
      return [];
    if (
      getOrganizationPlanServerSide(parsedOrg.cloudConfig ?? undefined) ===
      "cloud:hobby"
    ) {
      return [];
    }
    return [{ dbOrg, parsedOrg }];
  });

  if (eligibleOrgs.length === 0) {
    logger.info("[CloudUsageSpikeAlert] No eligible paying orgs to check");
    return noWork;
  }

  const eligibleProjectIds = eligibleOrgs.flatMap(({ dbOrg }) =>
    dbOrg.projects.map((project) => project.id),
  );
  const [dailyCache, rollingRows] = await Promise.all([
    loadDailyUsageCache(
      redisClient,
      windows.todayKey,
      new Date(windows.cacheFromMs),
      new Date(windows.todayStartMs),
      projectToOrgId,
      eligibleProjectIds,
    ),
    getBillableUnitCountsForAllProjectsInRange({
      from: new Date(rollingFromMs),
      to: new Date(rollingToMs),
    }),
  ]);

  const rollingUnitsByProject = new Map<string, number>();
  for (const row of rollingRows) {
    rollingUnitsByProject.set(
      row.projectId,
      (rollingUnitsByProject.get(row.projectId) ?? 0) + row.count,
    );
  }

  let spikesDetected = 0;
  let emailsSent = 0;
  const failedOrgIds: string[] = [];

  for (const { dbOrg, parsedOrg } of eligibleOrgs) {
    const projectUnits = dbOrg.projects
      .map((project) => ({
        projectId: project.id,
        projectName: project.name,
        units: rollingUnitsByProject.get(project.id) ?? 0,
      }))
      .filter((project) => project.units > 0);
    const rollingUnits = projectUnits.reduce((sum, p) => sum + p.units, 0);

    const dailyUnits = dailyCache.orgs[dbOrg.id] ?? {};
    const baseline = computeBaselineDailyAvg({
      dailyUnits,
      todayStartMs: windows.todayStartMs,
      baselineStartMs: windows.baselineStartMs,
      ledgerStartMs: dailyCache.ledgerStartMs,
      orgCreatedAtMs: dbOrg.createdAt.getTime(),
    });

    const rawState = await redisClient.get(stateKey(dbOrg.id));
    const state = rawState ? (JSON.parse(rawState) as UsageSpikeState) : null;
    const decision = evaluateUsageSpike({
      rollingUnits,
      baseline,
      state,
      nowMs: now.getTime(),
    });

    if (decision.nextState === null) {
      if (state) await redisClient.del(stateKey(dbOrg.id));
    } else if (!decision.frozen) {
      await redisClient.set(
        stateKey(dbOrg.id),
        JSON.stringify(decision.nextState),
        "EX",
        Math.ceil(SPIKE_FROZEN_BASELINE_MS / 1000),
      );
    }

    if (!decision.exceeds) continue;
    spikesDetected += 1;

    const recipients = await getOwnerAndAdminEmails(dbOrg.id);
    if (recipients.length === 0) {
      logger.warn(
        `[CloudUsageSpikeAlert] No owner/admin emails for org ${dbOrg.id}`,
      );
      continue;
    }

    const notifyKey = notificationKey(dbOrg.id, windows.todayKey);
    const acquired = await redisClient.set(
      notifyKey,
      "1",
      "EX",
      NOTIFICATION_TTL_SECONDS,
      "NX",
    );
    if (acquired !== "OK") {
      logger.info(
        `[CloudUsageSpikeAlert] Skipping org ${dbOrg.id}: already notified on ${windows.todayKey}`,
      );
      continue;
    }

    try {
      const includedUnits = includedUnitsForPlan(
        getOrganizationPlanServerSide(parsedOrg.cloudConfig ?? undefined),
      );
      const cycleStart = getBillingCycleStart(parsedOrg, now);
      const cycleEnd = getBillingCycleEnd(parsedOrg, now);
      const cycleUnitsSoFar = await sumOrgUnitsInRange(
        dbOrg.projects.map((project) => project.id),
        cycleStart,
        new Date(rollingToMs),
      );
      const remainingCycleDays =
        Math.max(0, cycleEnd.getTime() - now.getTime()) / DAY_MS;
      const previousCycleStart = getBillingCycleStart(
        parsedOrg,
        new Date(cycleStart.getTime() - 1),
      );

      const topProjects: UsageSpikeProjectContributor[] = [...projectUnits]
        .sort((a, b) => b.units - a.units)
        .slice(0, TOP_PROJECTS_LIMIT)
        .map((project) => ({
          ...project,
          sharePercent: (project.units / rollingUnits) * 100,
        }));

      await sendCloudUsageSpikeAlertEmail({
        env: {
          EMAIL_FROM_ADDRESS: env.EMAIL_FROM_ADDRESS,
          SMTP_CONNECTION_URL: env.SMTP_CONNECTION_URL,
          NEXTAUTH_URL: env.NEXTAUTH_URL,
          NEXT_PUBLIC_LANGFUSE_CLOUD_REGION:
            env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
        },
        orgId: dbOrg.id,
        orgName: dbOrg.name,
        data: {
          organizationName: dbOrg.name,
          evaluatedAtUtc: `${now.toISOString().slice(0, 16).replace("T", " ")} UTC`,
          last24hUnits: rollingUnits,
          last24hUsageUsd: Math.max(
            0,
            usageOverageUsd(cycleUnitsSoFar, includedUnits) -
              usageOverageUsd(
                Math.max(0, cycleUnitsSoFar - rollingUnits),
                includedUnits,
              ),
          ),
          baselineDailyAvg: decision.baselineDailyAvg,
          baselineDays: decision.baselineDays,
          baselineFrozen: decision.frozen,
          spikeMultiple:
            decision.baselineDailyAvg > 0
              ? rollingUnits / decision.baselineDailyAvg
              : null,
          cycleEndDateUtc: utcDayKey(cycleEnd.getTime() - 1),
          cycleUnitsSoFar,
          cycleUsageUsd: usageOverageUsd(cycleUnitsSoFar, includedUnits),
          projectedCycleUsageUsd: usageOverageUsd(
            cycleUnitsSoFar + rollingUnits * remainingCycleDays,
            includedUnits,
          ),
          previousCycleUsageUsd: usageOverageUsd(
            sumDailyUnitsBetween(
              dailyUnits,
              previousCycleStart.getTime(),
              cycleStart.getTime(),
            ),
            includedUnits,
          ),
          includedUnits,
          topProjects,
        },
        recipients,
      });

      emailsSent += 1;
    } catch (error) {
      failedOrgIds.push(dbOrg.id);
      await redisClient.del(notifyKey).catch((delErr) => {
        logger.error(
          `[CloudUsageSpikeAlert] Failed to release notification key for org ${dbOrg.id}`,
          delErr,
        );
      });
      logger.error(
        `[CloudUsageSpikeAlert] Failed to send spike alert for org ${dbOrg.id}`,
        error,
      );
    }
  }

  logger.info("[CloudUsageSpikeAlert] Hourly check completed", {
    checkedOrgs: eligibleOrgs.length,
    spikesDetected,
    emailsSent,
    failedOrgs: failedOrgIds.length,
  });

  if (failedOrgIds.length > 0) {
    // Throwing fails the BullMQ job so it is retried. Orgs already emailed hold
    // their notification key and are skipped on the retry.
    throw new Error(
      `Usage spike alert failed for ${failedOrgIds.length} org(s) on ${windows.todayKey}`,
    );
  }

  return {
    checkedOrgs: eligibleOrgs.length,
    spikesDetected,
    emailsSent,
  };
}
