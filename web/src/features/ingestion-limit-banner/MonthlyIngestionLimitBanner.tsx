import { useMemo } from "react";
import { useSession } from "next-auth/react";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { useIsCloudBillingAvailable } from "@/src/ee/features/billing/utils/isCloudBilling";
import { env } from "@/src/env.mjs";
import { hasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";

export function useMonthlyIngestionLimitBanner() {
  const session = useSession();
  const { organization } = useQueryProjectOrOrganization();
  const isCloudBilling = useIsCloudBillingAvailable();

  const canManageBilling = useMemo(() => {
    if (!organization) {
      return false;
    }
    return hasOrganizationAccess({
      session: session.data,
      organizationId: organization.id,
      scope: "langfuseCloudBilling:CRUD",
    });
  }, [organization, session.data]);

  if (
    !isCloudBilling ||
    session.status !== "authenticated" ||
    !organization ||
    !organization.cloudMonthlyIngestionLimit ||
    organization.cloudMonthlyIngestionLimit <= 0
  ) {
    return null;
  }

  const state = organization.cloudMonthlyIngestionLimitState;
  if (state !== "WARNING" && state !== "BLOCKED") {
    return null;
  }

  const enforcementEnabled =
    session.data?.environment.cloudIngestionLimitEnforcementEnabled === true;
  const isBlocked = state === "BLOCKED" && enforcementEnabled;
  const basePath = env.NEXT_PUBLIC_BASE_PATH ?? "";

  return {
    organizationName: organization.name,
    currentUsage: organization.cloudCurrentCycleUsage ?? 0,
    monthlyLimit: organization.cloudMonthlyIngestionLimit,
    severity: isBlocked ? ("critical" as const) : ("warning" as const),
    billingSettingsHref: canManageBilling
      ? `${basePath}/organization/${organization.id}/settings/billing`
      : undefined,
  };
}
