import { useMemo } from "react";
import type { FilterState } from "@langfuse/shared";

import { GatewayAnalyticsWidgetCard } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/components/GatewayAnalyticsWidgetCard/GatewayAnalyticsWidgetCard";
import { GatewayUnpricedUsageAlert } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/components/GatewayUnpricedUsageAlert/GatewayUnpricedUsageAlert";
import { GATEWAY_ANALYTICS_WIDGETS } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/constants/gatewayAnalyticsWidgets";
import {
  type GatewayAnalyticsFetchQuery,
  useGatewayAnalyticsFetchQuery,
} from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayAnalyticsFetchQuery";
import { useGatewayAnalyticsFilters } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayAnalyticsFilters";
import { useGatewayAnalyticsLabels } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayAnalyticsLabels";
import { useGatewayUnpricedUsage } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayUnpricedUsage";
import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  toAbsoluteTimeRange,
  type TimeRange,
} from "@/src/utils/date-range-utils";

/** Members only see their own usage, so per-user tiles would show just them. */
const OWN_USAGE_WIDGETS = GATEWAY_ANALYTICS_WIDGETS.filter(
  (widget) => widget.dimensionLabels !== "users",
);

export function GatewayAnalyticsDashboard({
  organizationId,
  timeRange,
  canManageGateway,
}: {
  organizationId: string;
  timeRange: TimeRange;
  canManageGateway: boolean;
}) {
  const absoluteTimeRange = useMemo(
    () => toAbsoluteTimeRange(timeRange),
    [timeRange],
  );
  const fetchQuery = useGatewayAnalyticsFetchQuery(organizationId);
  const hasGroupsEntitlement = useHasEntitlement(GATEWAY_GROUPS_ENTITLEMENT);
  const {
    labels,
    groupLabels,
    apiKeyOwnerById,
    isPending: labelsPending,
    hasGroups,
  } = useGatewayAnalyticsLabels(organizationId);
  const { filters } = useGatewayAnalyticsFilters({
    labels,
    groupLabels,
    apiKeyOwnerById,
    canFilterByUser: canManageGateway,
    hasGroupsEntitlement,
    hasGroups,
  });

  return (
    <div className="flex flex-col gap-4">
      {absoluteTimeRange && (
        <GatewayAnalyticsWidgets
          organizationId={organizationId}
          fetchQuery={fetchQuery}
          timeRange={absoluteTimeRange}
          filters={filters}
          labels={labels}
          labelsPending={labelsPending}
          canManageGateway={canManageGateway}
        />
      )}
    </div>
  );
}

function GatewayAnalyticsWidgets({
  organizationId,
  fetchQuery,
  timeRange,
  filters,
  labels,
  labelsPending,
  canManageGateway,
}: {
  organizationId: string;
  fetchQuery: GatewayAnalyticsFetchQuery;
  timeRange: { from: Date; to: Date };
  filters: FilterState;
  labels: ReturnType<typeof useGatewayAnalyticsLabels>["labels"];
  labelsPending: boolean;
  canManageGateway: boolean;
}) {
  // Only gateway managers see org-wide unpriced usage; only users who can open
  // and edit organization models get the link to add missing prices.
  const unpricedUsage = useGatewayUnpricedUsage({
    fetchQuery,
    timeRange,
    filters,
    enabled: canManageGateway,
  });
  const canReadOrganizationModels = useHasOrganizationAccess({
    organizationId,
    scope: "organizationModels:read",
  });
  const canEditOrganizationModels = useHasOrganizationAccess({
    organizationId,
    scope: "organizationModels:CUD",
  });
  const canAddModelPrices =
    canReadOrganizationModels && canEditOrganizationModels;

  return (
    <>
      {unpricedUsage && unpricedUsage.models.length > 0 ? (
        <GatewayUnpricedUsageAlert
          organizationId={organizationId}
          canAddModelPrices={canAddModelPrices}
          usage={unpricedUsage}
        />
      ) : null}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-6">
        {(canManageGateway ? GATEWAY_ANALYTICS_WIDGETS : OWN_USAGE_WIDGETS).map(
          (widget) => (
            <GatewayAnalyticsWidgetCard
              key={widget.id}
              fetchQuery={fetchQuery}
              widget={widget}
              timeRange={timeRange}
              filters={filters}
              dimensionLabelMap={
                widget.dimensionLabels && labels[widget.dimensionLabels]
              }
              isWaitingForLabels={
                Boolean(widget.dimensionLabels) && labelsPending
              }
            />
          ),
        )}
      </div>
    </>
  );
}
