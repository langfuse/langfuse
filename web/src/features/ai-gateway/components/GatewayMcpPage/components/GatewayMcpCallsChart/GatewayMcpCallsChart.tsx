import { useMemo } from "react";
import { MAX_TIME_SERIES_BREAKDOWN_VALUES } from "@langfuse/shared/query";

import { buildMcpCallsChartData } from "@/src/features/ai-gateway/components/GatewayMcpPage/components/GatewayMcpCallsChart/fns/buildMcpCallsChartData";
import { useGatewayMcpServerSelection } from "@/src/features/ai-gateway/components/GatewayMcpPage/hooks/useGatewayMcpServerSelection";
import {
  GATEWAY_TIME_SERIES_INTERVALS,
  type GatewayTimeSeriesInterval,
} from "@/src/features/ai-gateway/constants/gatewayTimeSeriesIntervals";
import type { useGatewayMcpServersTableState } from "@/src/features/ai-gateway/hooks/useGatewayMcpServersTableState";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { api } from "@/src/utils/api";

export type GatewayMcpCallsChartProps = {
  organizationId: string;
  timeRange: { from: Date; to: Date };
  interval: GatewayTimeSeriesInterval;
  onIntervalChange: (interval: GatewayTimeSeriesInterval) => void;
  table: ReturnType<typeof useGatewayMcpServersTableState>;
};

export function GatewayMcpCallsChart({
  organizationId,
  timeRange,
  interval,
  onIntervalChange,
  table,
}: GatewayMcpCallsChartProps) {
  const { selection, tags, removeTag } = useGatewayMcpServerSelection(
    organizationId,
    table,
  );
  const selectedServers =
    selection.status === "selected" ? selection.servers : undefined;
  const querySelection =
    selection.status === "selected" ? selection.querySelection : undefined;
  const labels = useMemo(() => {
    if (
      !selectedServers ||
      selectedServers.length === 0 ||
      selectedServers.length > MAX_TIME_SERIES_BREAKDOWN_VALUES
    ) {
      return undefined;
    }
    return new Map(selectedServers.map(({ value, label }) => [value, label]));
  }, [selectedServers]);

  const query = api.aiGateway.mcp.getCallsTimeSeries.useQuery(
    {
      orgId: organizationId,
      fromTimestamp: timeRange.from,
      toTimestamp: timeRange.to,
      granularity: interval,
      type: table.type,
      selection: querySelection,
    },
    {
      enabled: selection.status === "none" || selection.status === "selected",
    },
  );

  const prepared = useMemo(() => {
    if (!query.data) return { data: [], config: {} };
    return buildMcpCallsChartData({
      groupByServer: query.data.groupByServer,
      points: query.data.points,
      labels,
    });
  }, [query.data, labels]);

  const handleIntervalChange = (value: string) => {
    const option = GATEWAY_TIME_SERIES_INTERVALS.find(
      (candidate) => candidate.value === value,
    );
    if (option) onIntervalChange(option.value);
  };

  const handleRetryQuery = () => {
    query.refetch().catch(() => undefined);
  };

  const statusContent = (() => {
    if (selection.status === "error") {
      return {
        type: "error" as const,
        message: "The selected MCP servers could not be loaded.",
        onRetry: selection.onRetry,
      };
    }
    if (query.isError) {
      return {
        type: "error" as const,
        message: query.error.message || "MCP calls could not be loaded.",
        onRetry: handleRetryQuery,
      };
    }
    if (selection.status === "loading" || query.isPending) {
      return {
        type: "loading" as const,
        progress: { type: "spinner" as const },
      };
    }
    return undefined;
  })();

  return (
    <div className="ph-no-capture h-96 min-w-0 shrink-0">
      <WidgetChartCard
        title="Calls"
        description="Select rows below to filter calls."
        chartType="BAR_TIME_SERIES"
        data={prepared.data}
        config={prepared.config}
        content={statusContent}
        zeroBaseline
        filter={{
          label: "Selected servers",
          items: tags,
          onRemove: removeTag,
        }}
        tabs={{
          value: interval,
          options: [...GATEWAY_TIME_SERIES_INTERVALS],
          onValueChange: handleIntervalChange,
          variant: "toggle",
        }}
      />
    </div>
  );
}
