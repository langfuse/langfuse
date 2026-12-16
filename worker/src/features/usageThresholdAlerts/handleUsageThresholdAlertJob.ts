import { hasEntitlementBasedOnPlan, parseDbOrg, Role } from "@langfuse/shared";
import {
  prisma,
  type UsageThresholdAlertPeriod,
} from "@langfuse/shared/src/db";
import {
  getBillableUnitCountsByProjectAndBucket,
  getOrganizationPlanServerSide,
  getProjectAdminEmails,
  getUsageThresholdPeriodWindow,
  isUsageThresholdAlertTriggeredInPeriod,
  logger,
  recordIncrement,
  sendUsageThresholdAlertEmail,
  traceException,
  type UsageThresholdProjectBreakdownItem,
} from "@langfuse/shared/src/server";
import type { Job } from "bullmq";
import { env } from "../../env";

type PeriodUsageSummary = {
  periodStart: Date;
  periodEnd: Date;
  orgTotal: number;
  byProjectId: Map<string, number>;
  projectBreakdown: UsageThresholdProjectBreakdownItem[];
};

const fetchUsageForPeriod = async ({
  projects,
  periodStart,
  periodEnd,
  now,
}: {
  projects: Array<{ id: string; name: string }>;
  periodStart: Date;
  periodEnd: Date;
  now: Date;
}): Promise<PeriodUsageSummary> => {
  const byProjectId = new Map<string, number>();

  if (projects.length === 0 || periodStart >= now) {
    return {
      periodStart,
      periodEnd,
      orgTotal: 0,
      byProjectId,
      projectBreakdown: [],
    };
  }

  const rangeEnd = new Date(Math.min(periodEnd.getTime(), now.getTime()));
  const rows = await getBillableUnitCountsByProjectAndBucket({
    projectIds: projects.map((p) => p.id),
    from: periodStart,
    to: rangeEnd,
    granularity: "day",
  });

  let orgTotal = 0;
  for (const row of rows) {
    orgTotal += row.count;
    byProjectId.set(
      row.projectId,
      (byProjectId.get(row.projectId) ?? 0) + row.count,
    );
  }

  const projectNameById = new Map(projects.map((p) => [p.id, p.name]));
  const projectBreakdown: UsageThresholdProjectBreakdownItem[] = Array.from(
    byProjectId.entries(),
  )
    .filter(([, usage]) => usage > 0)
    .map(([projectId, usage]) => ({
      projectId,
      projectName: projectNameById.get(projectId) ?? projectId,
      usage,
    }))
    .sort((a, b) => b.usage - a.usage);

  return {
    periodStart,
    periodEnd,
    orgTotal,
    byProjectId,
    projectBreakdown,
  };
};

export const handleUsageThresholdAlertJob = async (
  job: Job<{ orgId: string }>,
  referenceDate?: Date,
) => {
  const { orgId } = job.data;

  if (env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "legacy") {
    logger.debug(
      `[USAGE THRESHOLD ALERTS] Legacy write mode enabled, skipping org ${orgId}`,
    );
    return;
  }

  logger.info(`[USAGE THRESHOLD ALERTS] Processing org ${orgId}`);

  const orgData = await prisma.organization.findFirst({
    where: { id: orgId },
    include: {
      usageThresholdAlerts: true,
      projects: {
        where: { deletedAt: null },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      },
    },
  });

  if (!orgData) {
    logger.warn(`[USAGE THRESHOLD ALERTS] Organization ${orgId} not found`);
    return;
  }

  if (orgData.usageThresholdAlerts.length === 0) {
    logger.debug(
      `[USAGE THRESHOLD ALERTS] No alerts configured for org ${orgId}`,
    );
    return;
  }

  const parsedOrg = parseDbOrg(orgData);
  const plan = getOrganizationPlanServerSide(
    parsedOrg.cloudConfig ?? undefined,
  );
  if (
    !hasEntitlementBasedOnPlan({
      plan,
      entitlement: "usage-threshold-alerts",
    })
  ) {
    logger.info(
      `[USAGE THRESHOLD ALERTS] Org ${orgId} not entitled to usage threshold alerts (plan: ${plan})`,
    );
    return;
  }

  const now = referenceDate ?? new Date();
  const projectNameById = new Map(
    orgData.projects.map((project) => [project.id, project.name]),
  );

  try {
    // Evaluate each distinct period once per org job.
    const periodsNeeded = new Set<UsageThresholdAlertPeriod>(
      orgData.usageThresholdAlerts.map((alert) => alert.period),
    );
    const usageByPeriod = new Map<
      UsageThresholdAlertPeriod,
      PeriodUsageSummary
    >();

    for (const period of periodsNeeded) {
      const { periodStart, periodEnd } = getUsageThresholdPeriodWindow(
        orgData,
        period,
        now,
      );
      const summary = await fetchUsageForPeriod({
        projects: orgData.projects,
        periodStart,
        periodEnd,
        now,
      });
      usageByPeriod.set(period, summary);
    }

    let orgAdminEmailsCache: string[] | null = null;
    const getOrgAdminEmails = async (): Promise<string[]> => {
      if (orgAdminEmailsCache !== null) return orgAdminEmailsCache;
      const memberships = await prisma.organizationMembership.findMany({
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
      orgAdminEmailsCache = Array.from(
        new Set(
          memberships
            .map((m) => m.user?.email)
            .filter((email): email is string => Boolean(email)),
        ),
      );
      return orgAdminEmailsCache;
    };

    const projectAdminEmailsCache = new Map<string, string[]>();
    const getCachedProjectAdminEmails = async (
      projectId: string,
    ): Promise<string[]> => {
      const cached = projectAdminEmailsCache.get(projectId);
      if (cached) return cached;
      const emails = await getProjectAdminEmails(projectId);
      projectAdminEmailsCache.set(projectId, emails);
      return emails;
    };

    for (const alert of orgData.usageThresholdAlerts) {
      // Skip alerts targeting soft-deleted projects.
      if (alert.projectId && !projectNameById.has(alert.projectId)) {
        continue;
      }

      const periodSummary = usageByPeriod.get(alert.period);
      if (!periodSummary) continue;

      const { periodStart } = periodSummary;
      const threshold = Number(alert.threshold);
      const currentUsage = alert.projectId
        ? (periodSummary.byProjectId.get(alert.projectId) ?? 0)
        : periodSummary.orgTotal;

      if (currentUsage < threshold) {
        continue;
      }

      if (
        isUsageThresholdAlertTriggeredInPeriod(
          alert.lastTriggeredPeriodStart,
          periodStart,
        )
      ) {
        logger.debug(
          `[USAGE THRESHOLD ALERTS] Alert ${alert.id} for org ${orgId} already triggered for period ${periodStart.toISOString()}`,
        );
        continue;
      }

      // Atomic conditional claim guarantees at-most-once delivery per period
      // even if two workers evaluate the same organization concurrently.
      const claim = await prisma.usageThresholdAlert.updateMany({
        where: {
          id: alert.id,
          OR: [
            { lastTriggeredPeriodStart: null },
            { lastTriggeredPeriodStart: { lt: periodStart } },
          ],
        },
        data: {
          triggeredAt: now,
          lastTriggeredPeriodStart: periodStart,
        },
      });

      if (claim.count === 0) {
        logger.debug(
          `[USAGE THRESHOLD ALERTS] Alert ${alert.id} for org ${orgId} already claimed concurrently for period ${periodStart.toISOString()}`,
        );
        continue;
      }

      const recipients = alert.projectId
        ? await getCachedProjectAdminEmails(alert.projectId)
        : await getOrgAdminEmails();

      logger.info(
        `[USAGE THRESHOLD ALERTS] Triggering alert ${alert.id} for org ${orgId}${alert.projectId ? ` project ${alert.projectId}` : ""} - usage ${currentUsage} >= threshold ${threshold} (period ${alert.period})`,
      );

      if (recipients.length > 0) {
        try {
          await sendUsageThresholdAlertEmail({
            env,
            orgId,
            orgName: orgData.name,
            projectId: alert.projectId,
            projectName: alert.projectId
              ? projectNameById.get(alert.projectId)
              : undefined,
            alertTitle: alert.title,
            period: alert.period,
            periodStart,
            currentUsage,
            threshold,
            detectedAtUtc: now.toISOString().replace(".000Z", "Z"),
            projectBreakdown: alert.projectId
              ? undefined
              : periodSummary.projectBreakdown,
            recipients,
          });

          recordIncrement(
            "langfuse.queue.usage_threshold_alert_queue.emails_sent",
            1,
            { unit: "emails" },
          );
        } catch (emailError) {
          // Roll back the period claim so BullMQ retry can deliver the email.
          await prisma.usageThresholdAlert.update({
            where: { id: alert.id },
            data: {
              triggeredAt: alert.triggeredAt,
              lastTriggeredPeriodStart: alert.lastTriggeredPeriodStart,
            },
          });
          recordIncrement(
            "langfuse.queue.usage_threshold_alert_queue.email_failures",
            1,
            { unit: "emails" },
          );
          throw emailError;
        }
      }

      recordIncrement(
        "langfuse.queue.usage_threshold_alert_queue.triggered_alerts",
        1,
        {
          unit: "alerts",
          scope: alert.projectId ? "project" : "organization",
          period: alert.period,
        },
      );
    }

    recordIncrement(
      "langfuse.queue.usage_threshold_alert_queue.processed_orgs",
      1,
      { unit: "organizations" },
    );

    logger.info(`[USAGE THRESHOLD ALERTS] Completed job for org ${orgId}`);
  } catch (error) {
    logger.error(`[USAGE THRESHOLD ALERTS] Error processing org ${orgId}`, {
      error,
      orgId,
    });
    traceException(
      `[USAGE THRESHOLD ALERTS] Error processing org ${orgId}: ${error}`,
    );
    recordIncrement(
      "langfuse.queue.usage_threshold_alert_queue.failed_orgs",
      1,
      { unit: "organizations" },
    );
    throw error;
  }
};
