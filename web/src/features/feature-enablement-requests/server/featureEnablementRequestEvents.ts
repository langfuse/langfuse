import { env } from "@/src/env.mjs";
import { isRegionProduction } from "@/src/features/organizations/cloudRegions";
import { getServerPosthog } from "@/src/features/posthog-analytics/ServerPosthog";
import { type RequestableFeature } from "@/src/features/feature-enablement-requests/features";
import { type FeatureEnablementRequestStatus } from "@/src/features/feature-enablement-requests/server/featureEnablementRequestService";

/**
 * Records a member asking their org admins to enable a feature. The requester
 * is the distinct id; metadata only, sent from production Cloud regions;
 * never throws or waits.
 */
export function captureFeatureEnablementRequested(
  requesterUserId: string,
  properties: {
    orgId: string;
    feature: RequestableFeature;
    status: FeatureEnablementRequestStatus;
    isEmailSent: boolean;
  },
) {
  const region = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
  if (!region || !isRegionProduction(region)) return;
  try {
    getServerPosthog().capture({
      distinctId: requesterUserId,
      event: "feature_enablement:requested",
      properties,
    });
  } catch {}
}
