import type { FilterState } from "@langfuse/shared";

import { GATEWAY_ANALYTICS_WIDGET_SIZE_CLASSES } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/constants/gatewayAnalyticsWidgetSizeClasses";
import type { GatewayAnalyticsFetchQuery } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayAnalyticsFetchQuery";
import type { GatewayMcpAnalyticsWidget } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/types/gatewayAnalyticsWidget";
import { MultiQueryChart } from "@/src/features/dashboard-blocks/multi-query/MultiQueryChart";
import { cn } from "@/src/utils/tailwind";

export type GatewayMcpAnalyticsWidgetCardProps = {
  fetchQuery: GatewayAnalyticsFetchQuery;
  widget: GatewayMcpAnalyticsWidget;
  timeRange: { from: Date; to: Date };
  filters: FilterState;
};

export function GatewayMcpAnalyticsWidgetCard({
  fetchQuery,
  widget,
  timeRange,
  filters,
}: GatewayMcpAnalyticsWidgetCardProps) {
  return (
    <div
      className={cn(
        "ph-no-capture min-w-0",
        GATEWAY_ANALYTICS_WIDGET_SIZE_CLASSES[widget.size],
      )}
    >
      <MultiQueryChart
        config={widget.config}
        projectId=""
        dateRange={timeRange}
        filterState={filters}
        readPath="v4"
        fetchQuery={fetchQuery}
      />
    </div>
  );
}
