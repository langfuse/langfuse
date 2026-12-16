import { useMemo } from "react";
import { api } from "@/src/utils/api";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { type UsageThresholdAlertTarget } from "./UsageThresholdAlertDialogController";
import { UsageThresholdAlertsSection } from "./UsageThresholdAlertsSection";

export function OrganizationUsageThresholdAlertsSection({
  orgId,
  projects,
}: {
  orgId: string;
  projects: Array<{ id: string; name: string }>;
}) {
  const isEntitled = useHasEntitlement("usage-threshold-alerts");
  const canRead = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "organizationUsage:read",
  });
  const canManage = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "organization:update",
  });

  const query = api.usageThresholdAlerts.listByOrg.useQuery(
    { orgId },
    { enabled: canRead },
  );

  const target = useMemo<UsageThresholdAlertTarget>(
    () => ({ scope: "organization", orgId, projects }),
    [orgId, projects],
  );

  return (
    <UsageThresholdAlertsSection
      target={target}
      description="Get notified by email when billable units (traces, observations, scores, and facet results) across your organization or a specific project exceed configured thresholds. Works independently of Stripe, including AWS Marketplace and self-hosted deployments."
      showScopeColumn
      canCreate={isEntitled && canManage}
      canManage={canManage}
      alerts={query.data}
      isLoading={query.isLoading}
      isError={query.isError}
      errorMessage={query.error?.message}
      onMutated={() => {
        query.refetch();
      }}
    />
  );
}
