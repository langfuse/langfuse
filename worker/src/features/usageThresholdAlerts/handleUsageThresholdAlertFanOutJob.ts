import { prisma } from "@langfuse/shared/src/db";
import {
  UsageThresholdAlertQueue,
  logger,
  QueueJobs,
  recordIncrement,
} from "@langfuse/shared/src/server";
import { env } from "../../env";

/**
 * Hourly trigger for customer-configured usage threshold alerts.
 * Finds all organizations with at least one usage threshold alert and enqueues
 * one evaluation job per organization. Works identically across Stripe,
 * ClickHouse Billing (including AWS Marketplace), and self-hosted deployments.
 */
export const handleUsageThresholdAlertFanOutJob = async () => {
  if (env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "legacy") {
    logger.debug(
      "[USAGE THRESHOLD ALERTS] Legacy write mode does not populate billable_events, skipping fan-out",
    );
    return;
  }

  const orgs = await prisma.usageThresholdAlert.findMany({
    distinct: ["orgId"],
    select: { orgId: true },
  });

  if (orgs.length === 0) {
    logger.debug(
      "[USAGE THRESHOLD ALERTS] No organizations with usage threshold alerts",
    );
    return;
  }

  const queue = UsageThresholdAlertQueue.getInstance();
  if (!queue) {
    logger.error(
      "[USAGE THRESHOLD ALERTS] Queue unavailable, cannot fan out evaluation jobs",
    );
    return;
  }

  logger.info(
    `[USAGE THRESHOLD ALERTS] Fanning out to ${orgs.length} organizations`,
  );

  let enqueued = 0;
  for (const { orgId } of orgs) {
    try {
      await queue.add(QueueJobs.UsageThresholdAlertJob, { orgId });
      enqueued += 1;
    } catch (error) {
      logger.error(
        `[USAGE THRESHOLD ALERTS] Failed to enqueue evaluation job for org ${orgId}`,
        error,
      );
    }
  }

  recordIncrement(
    "langfuse.queue.usage_threshold_alert_queue.fanned_out_orgs",
    enqueued,
    { unit: "organizations" },
  );
};
