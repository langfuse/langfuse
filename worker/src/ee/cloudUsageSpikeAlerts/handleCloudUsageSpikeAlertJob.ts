import { prisma, Role } from "@langfuse/shared/src/db";
import { hasPaidBillingState, parseDbOrg } from "@langfuse/shared";
import {
  getDailyBillableUnitCountsForAllProjectsInRange,
  logger,
  redis,
  sendCloudUsageSpikeAlertEmail,
} from "@langfuse/shared/src/server";
import { env } from "../../env";
import {
  computeUsageSpikeWindow,
  detectOrgUsageSpikes,
  type EligibleOrgForSpikeDetection,
} from "./detectUsageSpikes";

const IDEMPOTENCY_TTL_SECONDS = 48 * 60 * 60; // 48 hours

export function getUsageSpikeIdempotencyKey(
  orgId: string,
  evaluatedDateUtc: string,
): string {
  return `langfuse:cloud:usage-spike-alert:${orgId}:${evaluatedDateUtc}`;
}

async function getOrgOwnerAndAdminEmails(orgId: string): Promise<string[]> {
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

export async function handleCloudUsageSpikeAlertJob(now: Date = new Date()) {
  if (!env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) {
    logger.debug(
      "[CloudUsageSpikeAlert] Skipping: not a Langfuse Cloud deployment",
    );
    return { checkedOrgs: 0, spikesDetected: 0, emailsSent: 0 };
  }

  if (env.LANGFUSE_CLOUD_USAGE_SPIKE_NOTIFICATIONS_ENABLED !== "true") {
    logger.debug(
      "[CloudUsageSpikeAlert] Skipping: LANGFUSE_CLOUD_USAGE_SPIKE_NOTIFICATIONS_ENABLED is not true",
    );
    return { checkedOrgs: 0, spikesDetected: 0, emailsSent: 0 };
  }

  const baselineDays = env.LANGFUSE_CLOUD_USAGE_SPIKE_BASELINE_DAYS;
  const multiplier = env.LANGFUSE_CLOUD_USAGE_SPIKE_MULTIPLIER;
  const minUnits = env.LANGFUSE_CLOUD_USAGE_SPIKE_MIN_UNITS;

  const { lastDayStart, lastDayEnd, baselineStart, evaluatedDateUtc } =
    computeUsageSpikeWindow(now, baselineDays);

  logger.info("[CloudUsageSpikeAlert] Starting daily usage spike check", {
    evaluatedDateUtc,
    baselineStart: baselineStart.toISOString(),
    lastDayStart: lastDayStart.toISOString(),
    lastDayEnd: lastDayEnd.toISOString(),
    baselineDays,
    multiplier,
    minUnits,
  });

  const dbOrgs = await prisma.organization.findMany({
    include: {
      projects: {
        where: { deletedAt: null },
        select: { id: true, name: true },
      },
    },
  });

  const eligibleOrgs: EligibleOrgForSpikeDetection[] = [];
  for (const org of dbOrgs) {
    const parsedOrg = parseDbOrg(org);
    if (!hasPaidBillingState(parsedOrg)) {
      continue;
    }
    if (parsedOrg.cloudConfig?.usageSpikeNotificationsDisabled === true) {
      continue;
    }
    if (org.projects.length === 0) {
      continue;
    }
    eligibleOrgs.push({
      id: org.id,
      name: org.name,
      projects: org.projects,
    });
  }

  if (eligibleOrgs.length === 0) {
    logger.info("[CloudUsageSpikeAlert] No eligible paying orgs to check");
    return { checkedOrgs: 0, spikesDetected: 0, emailsSent: 0 };
  }

  const dailyCounts = await getDailyBillableUnitCountsForAllProjectsInRange({
    from: baselineStart,
    to: lastDayEnd,
  });

  const spikes = detectOrgUsageSpikes({
    orgs: eligibleOrgs,
    dailyCounts,
    lastDayStart,
    baselineStart,
    baselineDays,
    multiplier,
    minUnits,
  });

  logger.info("[CloudUsageSpikeAlert] Spike detection completed", {
    evaluatedDateUtc,
    checkedOrgs: eligibleOrgs.length,
    spikesDetected: spikes.length,
  });

  let emailsSent = 0;
  const failedOrgIds: string[] = [];

  for (const spike of spikes) {
    const recipients = await getOrgOwnerAndAdminEmails(spike.orgId);
    if (recipients.length === 0) {
      logger.warn(
        `[CloudUsageSpikeAlert] No owner/admin emails for org ${spike.orgId}`,
      );
      continue;
    }

    const idempotencyKey = getUsageSpikeIdempotencyKey(
      spike.orgId,
      spike.evaluatedDateUtc,
    );

    // Atomic idempotency guard: max one notification per org per UTC day.
    if (redis) {
      const acquired = await redis.set(
        idempotencyKey,
        "1",
        "EX",
        IDEMPOTENCY_TTL_SECONDS,
        "NX",
      );
      if (acquired !== "OK") {
        logger.info(
          `[CloudUsageSpikeAlert] Skipping org ${spike.orgId}: already notified for ${spike.evaluatedDateUtc}`,
        );
        continue;
      }
    }

    try {
      await sendCloudUsageSpikeAlertEmail({
        env: {
          EMAIL_FROM_ADDRESS: env.EMAIL_FROM_ADDRESS,
          SMTP_CONNECTION_URL: env.SMTP_CONNECTION_URL,
          NEXTAUTH_URL: env.NEXTAUTH_URL,
          NEXT_PUBLIC_LANGFUSE_CLOUD_REGION:
            env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
        },
        orgId: spike.orgId,
        orgName: spike.orgName,
        evaluatedDateUtc: spike.evaluatedDateUtc,
        lastDayUnits: spike.lastDayUnits,
        baselineDailyAvg: spike.baselineDailyAvg,
        baselineDays: spike.baselineDays,
        spikeMultiple: spike.spikeMultiple,
        topProjects: spike.topProjects,
        recipients,
      });

      emailsSent += 1;
    } catch (error) {
      failedOrgIds.push(spike.orgId);
      if (redis) {
        await redis.del(idempotencyKey).catch((delErr) => {
          logger.error(
            `[CloudUsageSpikeAlert] Failed to release idempotency key for org ${spike.orgId}`,
            delErr,
          );
        });
      }
      logger.error(
        `[CloudUsageSpikeAlert] Failed to send spike alert for org ${spike.orgId}`,
        error,
      );
    }
  }

  if (failedOrgIds.length > 0) {
    // Throwing fails the BullMQ job so it is retried. Orgs already emailed hold
    // their idempotency key and are skipped on the retry.
    throw new Error(
      `Usage spike alert failed for ${failedOrgIds.length} org(s) on ${evaluatedDateUtc}`,
    );
  }

  return {
    checkedOrgs: eligibleOrgs.length,
    spikesDetected: spikes.length,
    emailsSent,
  };
}
