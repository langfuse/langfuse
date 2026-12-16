/**
 * Local dev/ops script to run the hourly Cloud usage spike check on demand.
 *
 * Usage (from repo root):
 *   LANGFUSE_CLOUD_USAGE_SPIKE_NOTIFICATIONS_ENABLED=true \
 *   NEXT_PUBLIC_LANGFUSE_CLOUD_REGION=DEV \
 *   pnpm --filter worker exec tsx src/scripts/trigger-usage-spike-check.ts
 */
import { handleCloudUsageSpikeAlertJob } from "../ee/cloudUsageSpikeAlerts/handleCloudUsageSpikeAlertJob";
import { logger } from "@langfuse/shared/src/server";

async function main() {
  const result = await handleCloudUsageSpikeAlertJob();
  logger.info("[trigger-usage-spike-check] Completed", result);
  process.exit(0);
}

main().catch((err) => {
  logger.error("[trigger-usage-spike-check] Failed", err);
  process.exit(1);
});
