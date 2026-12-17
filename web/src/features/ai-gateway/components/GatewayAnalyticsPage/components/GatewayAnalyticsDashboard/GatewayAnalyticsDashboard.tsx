import { useMemo } from "react";
import {
  AI_GATEWAY_UNCHARGED_REASON_UNPRICED_CANCELLED,
  type FilterState,
} from "@langfuse/shared";

import { GatewayAnalyticsSectionHeader } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/components/GatewayAnalyticsSectionHeader/GatewayAnalyticsSectionHeader";
import { GatewayAnalyticsWidgetCard } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/components/GatewayAnalyticsWidgetCard/GatewayAnalyticsWidgetCard";
import { GatewayMcpAnalyticsWidgetCard } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/components/GatewayMcpAnalyticsWidgetCard/GatewayMcpAnalyticsWidgetCard";
import { GatewayUnpricedCancelledBanner } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/components/GatewayUnpricedCancelledBanner/GatewayUnpricedCancelledBanner";
import { GatewayUnpricedUsageAlert } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/components/GatewayUnpricedUsageAlert/GatewayUnpricedUsageAlert";
import { GATEWAY_ANALYTICS_WIDGETS } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/constants/gatewayAnalyticsWidgets";
import { GATEWAY_MCP_ANALYTICS_WIDGETS } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/constants/gatewayMcpAnalyticsWidgets";
import {
  type GatewayAnalyticsFetchQuery,
  useGatewayAnalyticsFetchQuery,
} from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayAnalyticsFetchQuery";
import { useGatewayAnalyticsFilters } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayAnalyticsFilters";
import { useGatewayAnalyticsLabels } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayAnalyticsLabels";
import { useGatewayUnpricedCancelledCount } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayUnpricedCancelledCount";
import { useGatewayUnpricedUsage } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayUnpricedUsage";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { GATEWAY_UNPRICED_CANCELLED_DATE_RANGE } from "@/src/features/ai-gateway/constants/gatewayUnpricedCancelled";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { buildGatewayTracesHref } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayTracesHref";
import { useGatewayIngestionNavProjectId } from "@/src/features/ai-gateway/hooks/useGatewayIngestionNavProjectId";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { useQueryOrganization } from "@/src/features/organizations/hooks";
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
  showMcp,
}: {
  organizationId: string;
  timeRange: TimeRange;
  canManageGateway: boolean;
  showMcp: boolean;
}) {
  const absoluteTimeRange = useMemo(
    () => toAbsoluteTimeRange(timeRange),
    [timeRange],
  );
  const fetchQuery = useGatewayAnalyticsFetchQuery(organizationId);
  const labelState = useGatewayAnalyticsLabels(organizationId);
  const { filters } = useGatewayAnalyticsFilters({
    ...labelState,
    canFilterByUser: canManageGateway,
  });

  return (
    <div className="flex flex-col gap-4">
      {absoluteTimeRange && (
        <GatewayAnalyticsWidgets
          organizationId={organizationId}
          fetchQuery={fetchQuery}
          timeRange={absoluteTimeRange}
          filters={filters}
          labels={labelState.labels}
          labelsPending={labelState.isPending}
          canManageGateway={canManageGateway}
          showMcp={showMcp}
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
  showMcp,
}: {
  organizationId: string;
  fetchQuery: GatewayAnalyticsFetchQuery;
  timeRange: { from: Date; to: Date };
  filters: FilterState;
  labels: ReturnType<typeof useGatewayAnalyticsLabels>["labels"];
  labelsPending: boolean;
  canManageGateway: boolean;
  showMcp: boolean;
}) {
  // Only gateway managers see org-wide unpriced usage; only users who can open
  // and edit organization models get the link to add missing prices.
  const unpricedUsage = useGatewayUnpricedUsage({
    fetchQuery,
    timeRange,
    filters,
    enabled: canManageGateway,
  });
  const unpricedCancelledCount = useGatewayUnpricedCancelledCount({
    organizationId,
    enabled: canManageGateway,
  });
  const organization = useQueryOrganization();
  const ingestionProjectId = useGatewayIngestionNavProjectId(organization);
  const { isV3Legacy } = useReadPath();
  const unpricedCancelledTracesHref = ingestionProjectId
    ? buildGatewayTracesHref({
        projectId: ingestionProjectId,
        subject: "unchargedReason",
        subjectId: AI_GATEWAY_UNCHARGED_REASON_UNPRICED_CANCELLED,
        dateRange: GATEWAY_UNPRICED_CANCELLED_DATE_RANGE,
        target: isV3Legacy ? "observations" : "traces",
      })
    : null;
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
      {unpricedCancelledCount > 0 ? (
        <GatewayUnpricedCancelledBanner
          count={unpricedCancelledCount}
          tracesHref={unpricedCancelledTracesHref}
        />
      ) : null}
      <div className="flex flex-col gap-3">
        {showMcp ? (
          <GatewayAnalyticsSectionHeader
            title="LLM usage"
            description="Spend, request volume, and token consumption across model connections."
          />
        ) : null}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-6">
          {(canManageGateway
            ? GATEWAY_ANALYTICS_WIDGETS
            : OWN_USAGE_WIDGETS
          ).map((widget) => (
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
          ))}
        </div>
      </div>
      {showMcp ? (
        <div className="flex flex-col gap-3 pt-2">
          <GatewayAnalyticsSectionHeader
            title="MCP execution"
            description="Tool calls, prompt gets, and resource reads routed through MCP Gateway."
            action={{
              text: "MCP Gateway",
              href: buildGatewayPagePath(
                organizationId,
                GATEWAY_PAGE_SLUGS.mcp,
              ),
            }}
          />
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-6">
            {GATEWAY_MCP_ANALYTICS_WIDGETS.map((widget) => (
              <GatewayMcpAnalyticsWidgetCard
                key={widget.id}
                fetchQuery={fetchQuery}
                widget={widget}
                timeRange={timeRange}
                filters={filters}
              />
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}
