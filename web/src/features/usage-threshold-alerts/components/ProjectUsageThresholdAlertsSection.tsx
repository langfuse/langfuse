import { useMemo } from "react";
import { api } from "@/src/utils/api";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { type UsageThresholdAlertTarget } from "./UsageThresholdAlertDialogController";
import { UsageThresholdAlertsSection } from "./UsageThresholdAlertsSection";

export function ProjectUsageThresholdAlertsSection({
  projectId,
}: {
  projectId: string;
}) {
  const isEntitled = useHasEntitlement("usage-threshold-alerts");
  const canRead = useHasProjectAccess({
    projectId,
    scope: "alerts:read",
  });
  const canManage = useHasProjectAccess({
    projectId,
    scope: "alerts:CUD",
  });

  const query = api.usageThresholdAlerts.listByProject.useQuery(
    { projectId },
    { enabled: canRead },
  );

  const target = useMemo<UsageThresholdAlertTarget>(
    () => ({ scope: "project", projectId }),
    [projectId],
  );

  return (
    <UsageThresholdAlertsSection
      target={target}
      description="Get notified by email when this project's billable units (traces, observations, scores, and facet results) exceed a threshold in the current billing month or UTC day."
      showScopeColumn={false}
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
