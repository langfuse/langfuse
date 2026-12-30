import { env } from "@/src/env.mjs";
import { isRegionProduction } from "@/src/features/organizations/cloudRegions";
import { getServerPosthog } from "@/src/features/posthog-analytics/ServerPosthog";

type InAppAgentQueueEvent =
  | "in_app_agent:message_queued_server"
  | "in_app_agent:queued_message_removed_server";

/**
 * Records a Halo follow-up queued or removed from the queue. Metadata only,
 * never the message; sent from production Cloud regions; never throws or waits.
 */
export function captureInAppAgentQueueEvent(
  event: InAppAgentQueueEvent,
  userId: string,
  properties: { organizationId: string; projectId: string },
) {
  const region = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
  if (!region || !isRegionProduction(region)) {
    return;
  }
  try {
    getServerPosthog().capture({ distinctId: userId, event, properties });
  } catch {}
}
