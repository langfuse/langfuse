import type { CloudRegionName } from "@/src/features/organizations/cloudRegions";

/**
 * The gateway feedback card delivers to Langfuse Cloud's Slack intake and
 * links to Tobias's calendar, so it stays hidden on self-hosted deployments,
 * HIPAA, and instances with custom support links.
 */
export function isGatewayFeedbackVisible({
  isLangfuseCloud,
  region,
  hasCustomSupportHref,
}: {
  isLangfuseCloud: boolean;
  region: CloudRegionName | undefined;
  hasCustomSupportHref: boolean;
}) {
  return isLangfuseCloud && region !== "HIPAA" && !hasCustomSupportHref;
}
