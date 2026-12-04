import type { Organization } from "@prisma/client";
import { env } from "../../../env";
import { hasEntitlementBasedOnPlan } from "../../../features/entitlements/entitlements";
import { parseDbOrg } from "../../../interfaces/parseDbOrg";
import { getOrganizationPlanServerSide } from "../../entitlements/getPlan";

export function hasExternalMediaStorageAccess(organization: Organization) {
  const plan = getOrganizationPlanServerSide(
    parseDbOrg(organization).cloudConfig ?? undefined,
  );
  return (
    hasEntitlementBasedOnPlan({
      plan,
      entitlement: "external-media-storage",
    }) || isExternalMediaStorageAllowlisted(organization)
  );
}

// The allowlist grants external media storage and its IAM role auth on Cloud.
// Self-hosted deployments require the entitlement from their license.
export function isExternalMediaStorageAllowlisted(organization: Organization) {
  return (
    Boolean(env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) &&
    env.LANGFUSE_EXTERNAL_MEDIA_STORAGE_ORGANIZATION_ID_ALLOWLIST.includes(
      organization.id,
    )
  );
}
