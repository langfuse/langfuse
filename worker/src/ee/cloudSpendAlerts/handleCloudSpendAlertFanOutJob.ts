import { Prisma, prisma } from "@langfuse/shared/src/db";
import {
  CloudSpendAlertQueue,
  logger,
  QueueJobs,
  recordIncrement,
} from "@langfuse/shared/src/server";

import { env } from "../../env";
import { isChbConfigured } from "./chbApiClient";

/**
 * Hourly trigger for ClickHouse-billed organizations' spend alerts and for
 * unit-based usage alerts (manual/marketplace/committed-spend orgs).
 *
 * Stripe-billed orgs get their $ spend alerts from the usage metering job,
 * which enqueues a per-org alert job after pushing the hour's meter events.
 * Neither CHB orgs nor manual/marketplace orgs pass through that loop, so this
 * fan-out enqueues one evaluation job per matching org each hour.
 */
export const handleCloudSpendAlertFanOutJob = async () => {
  const chbEnabled = isChbConfigured();
  const unitAlertsGloballyEnabled =
    env.LANGFUSE_CLOUD_UNIT_ALERTS_ENABLED === "true";
  const unitAlertsOptInOrgIds =
    env.LANGFUSE_CLOUD_UNIT_ALERTS_OPT_IN_ORG_IDS ?? [];
  const unitAlertsEnabled =
    env.LANGFUSE_MIGRATION_V4_WRITE_MODE !== "legacy" &&
    (unitAlertsGloballyEnabled || unitAlertsOptInOrgIds.length > 0);

  if (!chbEnabled && !unitAlertsEnabled) {
    logger.debug(
      "[CLOUD SPEND ALERTS] Neither CHB nor unit alerts are configured, nothing to fan out",
    );
    return;
  }

  const orgIds = new Set<string>();

  if (chbEnabled) {
    const chbOrgs = await prisma.organization.findMany({
      where: {
        // Carrying an attached plan is what makes an org CHB-billed and paying.
        // A cancelled org keeps `clickhouse.organizationId` but loses this.
        cloudConfig: {
          path: ["clickhouse", "attachedPlanId"],
          not: Prisma.DbNull,
        },
        cloudSpendAlerts: { some: {} },
      },
      select: { id: true },
    });
    for (const org of chbOrgs) orgIds.add(org.id);
  }

  if (unitAlertsEnabled) {
    const unitOrgs = await prisma.organization.findMany({
      where: {
        ...(unitAlertsGloballyEnabled
          ? {}
          : { id: { in: unitAlertsOptInOrgIds } }),
        cloudSpendAlerts: { some: { type: "UNITS" } },
      },
      select: { id: true },
    });
    for (const org of unitOrgs) orgIds.add(org.id);
  }

  if (orgIds.size === 0) {
    logger.debug(
      "[CLOUD SPEND ALERTS] No CHB or unit-alert orgs with alerts configured",
    );
    return;
  }

  logger.info(
    `[CLOUD SPEND ALERTS] Fanning out to ${orgIds.size} organizations`,
  );

  const queue = CloudSpendAlertQueue.getInstance();
  if (!queue) {
    logger.error(
      "[CLOUD SPEND ALERTS] Spend alert queue unavailable, cannot fan out",
    );
    return;
  }

  let enqueued = 0;
  for (const orgId of orgIds) {
    try {
      await queue.add(QueueJobs.CloudSpendAlertJob, { orgId });
      enqueued += 1;
    } catch (error) {
      // One org failing to enqueue must not cost the rest their hour.
      logger.error(
        `[CLOUD SPEND ALERTS] Failed to enqueue spend alert job for org ${orgId}`,
        error,
      );
    }
  }

  recordIncrement(
    "langfuse.queue.cloud_spend_alert_queue.fanned_out_orgs",
    enqueued,
    { unit: "organizations" },
  );
};
