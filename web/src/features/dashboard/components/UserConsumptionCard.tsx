/* eslint-disable @repo/no-style-props */
import { type FilterState, getGenerationLikeTypes } from "@langfuse/shared";
import type { PresetSelectionActions } from "./home-preset-registry";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { type DataPoint } from "@/src/features/widgets/chart-library/chart-props";
import { type QueryType, type ViewVersion } from "@langfuse/shared/query";
import { mapLegacyUiTableFilterToView } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { isChartDataEmpty } from "@/src/features/widgets/chart-library/isChartDataEmpty";
import { traceViewQuery } from "@/src/features/dashboard/lib/dashboard-utils";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { cn } from "@/src/utils/tailwind";

// Cap on bars fetched and rendered; matches TracesBarListCard. The top list
// scrolls within the tile when they don't all fit.
const MAX_BARS = 20;

export const UserConsumptionCard = ({
  chart = "cost",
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
  /** Which single ranking the card renders. */
  chart?: "cost" | "traces";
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
  const userCostQuery: QueryType = {
    view: "observations",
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
  };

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
      queryId: `${schedulerId ?? "home:users"}:cost`,
      enabled: !isLoading && chart === "cost",
    },
  );

  const isV2 = metricsVersion === "v2";
  const countField = isV2 ? "uniq_traceId" : "count_count";

  const traceViewBase = traceViewQuery({ metricsVersion, globalFilterState });
  const traceMetric = traceViewBase.metrics[0] ?? {
    aggregation: "count",
    measure: "count",
  };
  const traceCountQuery: QueryType = {
    ...traceViewBase,
    dimensions: [{ field: "userId" }],
    timeDimension: null,
    fromTimestamp: fromTimestamp.toISOString(),
    toTimestamp: toTimestamp.toISOString(),
    orderBy: [
      {
        field: `${traceMetric.aggregation}_${traceMetric.measure}`,
        direction: "desc",
      },
    ],
    chartConfig: {
      type: "HORIZONTAL_BAR",
      row_limit: MAX_BARS,
    },
  };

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
      queryId: `${schedulerId ?? "home:users"}:traces`,
      enabled: !isLoading && chart === "traces",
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

  const item =
    chart === "cost"
      ? ({
          title: "User cost",
          data: transformedCost,
          isPending: user.isPending,
          label: "USD",
          unit: "USD",
        } as const)
      : ({
          title: "User trace count",
          data: transformedNumberOfTraces,
          isPending: traces.isPending,
          label: "Traces",
          unit: "traces",
        } as const);
  const chartData = item.data;

  return (
    <div className={cn(className, "h-full")}>
      <WidgetChartCard
        chartType="HORIZONTAL_BAR"
        actions={actionsForSelection?.({}) ?? actions}
        title={item.title}
        content={(() => {
          if (isLoading || item.isPending)
            return { type: "loading", progress: { type: "spinner" } };
          if (isChartDataEmpty(chartData))
            return {
              type: "empty",
              description:
                "Consumption per user is tracked by passing their ids on traces.",
              href: "https://langfuse.com/docs/observability/features/users",
            };
          return undefined;
        })()}
        data={chartData}
        rowLimit={MAX_BARS}
        label={item.label}
        unit={item.unit}
      />
    </div>
  );
};
