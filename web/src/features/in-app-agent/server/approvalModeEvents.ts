import { env } from "@/src/env.mjs";
import { isRegionProduction } from "@/src/features/organizations/cloudRegions";
import { getServerPosthog } from "@/src/features/posthog-analytics/ServerPosthog";
import type { InAppAgentApprovalMode } from "@langfuse/shared/in-app-agent";

/**
 * Records a Halo conversation switching approval mode. Metadata only, sent
 * from production Cloud regions; never throws or waits.
 */
export function captureInAppAgentApprovalModeChanged(
  userId: string,
  properties: {
    approvalMode: InAppAgentApprovalMode;
    source: "composer" | "tool_card" | "new_conversation";
  },
) {
  const region = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
  if (!region || !isRegionProduction(region)) {
    return;
  }
  try {
    getServerPosthog().capture({
      distinctId: userId,
      event: "in_app_agent:approval_mode_changed_server",
      properties,
    });
  } catch {}
}
