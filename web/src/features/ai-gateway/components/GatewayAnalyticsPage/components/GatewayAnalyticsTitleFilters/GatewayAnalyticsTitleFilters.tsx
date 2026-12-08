import type { ReactNode } from "react";

import { GatewayAnalyticsFilterBar } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/components/GatewayAnalyticsTitleFilters/components/GatewayAnalyticsFilterBar/GatewayAnalyticsFilterBar";
import { useGatewayAnalyticsFilters } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayAnalyticsFilters";
import { useGatewayAnalyticsLabels } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayAnalyticsLabels";
import { useGatewayAnalyticsView } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayAnalyticsView";
import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";

/** Group, user, and gateway key filters next to the Overview title, as on the project Home page. */
export function GatewayAnalyticsTitleFilters({
  organizationId,
  canManageGateway,
}: {
  organizationId: string;
  canManageGateway: boolean;
}) {
  const hasGroupsEntitlement = useHasEntitlement(GATEWAY_GROUPS_ENTITLEMENT);
  const {
    labels,
    groupLabels,
    apiKeyOwnerById,
    isPending: labelsPending,
  } = useGatewayAnalyticsLabels(organizationId);
  const { showGroupFilter, group, user, apiKey } = useGatewayAnalyticsFilters({
    labels,
    groupLabels,
    apiKeyOwnerById,
    canFilterByUser: canManageGateway,
    hasGroupsEntitlement,
    labelsPending,
  });

  return (
    <DashboardOnly organizationId={organizationId}>
      <GatewayAnalyticsFilterBar
        showGroupFilter={showGroupFilter}
        showUserFilter={canManageGateway}
        group={group}
        user={user}
        apiKey={apiKey}
      />
    </DashboardOnly>
  );
}

function DashboardOnly({
  organizationId,
  children,
}: {
  organizationId: string;
  children: ReactNode;
}) {
  const view = useGatewayAnalyticsView(organizationId);
  return view === "dashboard" || view === "loading" ? children : null;
}
