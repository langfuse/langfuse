/* eslint-disable @repo/no-style-props */
import { useState } from "react";
import { type FilterState, getGenerationLikeTypes } from "@langfuse/shared";
import type { PresetSelectionActions } from "./home-preset-registry";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { useDashboardCardTabs } from "@/src/features/dashboard/hooks/useDashboardCardTabs";
import { type DataPoint } from "@/src/features/widgets/chart-library/chart-props";
import { dashboardQuery, type ViewVersion } from "@langfuse/shared/query";
import { mapLegacyUiTableFilterToView } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { isChartDataEmpty } from "@/src/features/widgets/chart-library/isChartDataEmpty";
import { traceViewQuery } from "@/src/features/dashboard/lib/dashboard-utils";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { formatDashboardQueryError } from "@/src/features/dashboard/lib/formatDashboardError";
import { cn } from "@/src/utils/tailwind";

// Cap on bars fetched and rendered; matches TracesBarListCard. The top list
// scrolls within the tile when they don't all fit.
const MAX_BARS = 20;

export const UserConsumptionCard = ({
  actions,
  actionsForSelection,
  className,
  projectId,
  globalFilterState,
  fromTimestamp,
  toTimestamp,
  isLoading = false,
  metricsVersion,
  schedulerId,
}: {
  actions?: DataCardActions;
  actionsForSelection?: PresetSelectionActions;
  className?: string;
  projectId: string;
  globalFilterState: FilterState;
  fromTimestamp: Date;
  toTimestamp: Date;
  isLoading?: boolean;
  metricsVersion: ViewVersion;
  schedulerId?: string;
}) => {
  const userCostQuery = dashboardQuery(metricsVersion, "observations", {
    dimensions: [{ field: "userId" }],
    metrics: [
      { measure: "totalCost", aggregation: "sum" },
      { measure: "count", aggregation: "count" },
    ],
    filters: [
      ...mapLegacyUiTableFilterToView("observations", globalFilterState),
      {
        column: "type",
        operator: "any of",
        value: getGenerationLikeTypes(),
        type: "stringOptions",
      },
    ],
    timeDimension: null,
    fromTimestamp: fromTimestamp.toISOString(),
    toTimestamp: toTimestamp.toISOString(),
    orderBy: [{ field: "sum_totalCost", direction: "desc" }],
    chartConfig: {
      type: "HORIZONTAL_BAR",
      row_limit: MAX_BARS,
    },
  });

  const [retryCount, setRetryCount] = useState(0);

  const user = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: userCostQuery,
      version: metricsVersion,
    },
    {
      trpc: {
        context: {
          skipBatch: true,
        },
      },
      meta: { silentAllErrors: true },
      refreshKey: retryCount,
      queryId: `${schedulerId ?? "home:users"}:cost`,
      enabled: !isLoading,
    },
  );

  const isV2 = metricsVersion === "v2";
  const countField = isV2 ? "uniq_traceId" : "count_count";

  const traceCountQuery = traceViewQuery({
    metricsVersion,
    globalFilterState,
    query: {
      dimensions: [{ field: "userId" }],
      timeDimension: null,
      fromTimestamp: fromTimestamp.toISOString(),
      toTimestamp: toTimestamp.toISOString(),
      orderBy: [{ field: countField, direction: "desc" }],
      chartConfig: {
        type: "HORIZONTAL_BAR",
        row_limit: MAX_BARS,
      },
    },
  });

  const traces = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: traceCountQuery,
      version: metricsVersion,
    },
    {
      trpc: {
        context: {
          skipBatch: true,
        },
      },
      meta: { silentAllErrors: true },
      refreshKey: retryCount,
      queryId: `${schedulerId ?? "home:users"}:traces`,
      enabled: !isLoading,
    },
  );

  const transformedNumberOfTraces: DataPoint[] = traces.data
    ? traces.data
        .filter((item) => item.userId !== undefined)
        .map((item) => {
          return {
            dimension: item.userId as string,
            metric: item[countField] ? Number(item[countField]) : 0,
            time_dimension: undefined,
          };
        })
    : [];

  const transformedCost: DataPoint[] = user.data
    ? user.data
        .filter((item) => item.userId !== undefined)
        .map((item) => {
          return {
            dimension: (item.userId as string | null | undefined) ?? "Unknown",
            metric: item.sum_totalCost ? Number(item.sum_totalCost) : 0,
            time_dimension: undefined,
          };
        })
    : [];

  const totalCost = user.data?.reduce(
    (acc, curr) => acc + (Number(curr.sum_totalCost) || 0),
    0,
  );

  const totalTraces = traces.data?.reduce(
    (acc, curr) => acc + (Number(curr[countField]) || 0),
    0,
  );

  const data = [
    {
      tabTitle: "Token cost",
      data: transformedCost,
      totalMetric: formatUsd(totalCost, { style: "adaptive" }),
      metricDescription: "Total cost",
      chartMetricLabel: "USD",
      chartUnit: "USD",
    },
    {
      tabTitle: "Count of Traces",
      data: transformedNumberOfTraces,
      totalMetric: totalTraces
        ? formatNumber(totalTraces, { notation: "compact" })
        : formatNumber(0, { notation: "compact" }),
      metricDescription: "Total traces",
      chartMetricLabel: "Traces",
      chartUnit: "traces",
    },
  ] as const;

  const {
    selectedItem: item,
    selectedIndex,
    tabs,
  } = useDashboardCardTabs(data);
  const chartData = item.data;

  return (
    <div className={cn(className, "h-full")}>
      <WidgetChartCard
        chartType="HORIZONTAL_BAR"
        actions={actionsForSelection?.({ activeTab: tabs.value }) ?? actions}
        title="User consumption"
        tabs={tabs}
        content={(() => {
          const activeQuery = selectedIndex === 0 ? user : traces;
          if (isLoading || activeQuery.isPending)
            return { type: "loading", progress: { type: "spinner" } };
          if (activeQuery.isError && !activeQuery.data)
            return {
              type: "error",
              title: "Couldn't load user consumption",
              message: formatDashboardQueryError(
                activeQuery.errorCause ?? activeQuery.error,
              ),
              onRetry: () => setRetryCount((c) => c + 1),
            };
          if (isChartDataEmpty(chartData))
            return {
              type: "empty",
              description:
                "Consumption per user is tracked by passing their ids on traces.",
              href: "https://langfuse.com/docs/observability/features/users",
            };
          return undefined;
        })()}
        metric={{
          value: item.totalMetric,
          description: item.metricDescription,
        }}
        data={chartData}
        rowLimit={MAX_BARS}
        label={item.chartMetricLabel}
        unit={item.chartUnit}
      />
    </div>
  );
};
