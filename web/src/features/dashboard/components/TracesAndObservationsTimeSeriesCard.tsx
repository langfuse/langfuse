/* eslint-disable @repo/no-style-props */
import { type FilterState } from "@langfuse/shared";
import type { PresetSelectionActions } from "./home-preset-registry";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import {
  type DashboardDateRangeAggregationOption,
  dashboardDateRangeAggregationSettings,
} from "@/src/utils/date-range-utils";
import { type QueryType, type ViewVersion } from "@langfuse/shared/query";
import { mapLegacyUiTableFilterToView } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { isChartDataEmpty } from "@/src/features/widgets/chart-library/isChartDataEmpty";
import { type DataPoint } from "@/src/features/widgets/chart-library/chart-props";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { traceViewQuery } from "@/src/features/dashboard/lib/dashboard-utils";
import { useMemo } from "react";

export const TracesAndObservationsTimeSeriesCard = ({
  chart: requestedChart,
  actions,
  actionsForSelection,
  className,
  projectId,
  globalFilterState,
  fromTimestamp,
  toTimestamp,
  agg,
  isLoading = false,
  metricsVersion,
  schedulerId,
  syncId,
  sync,
}: {
  /**
   * Which single chart the card renders. Unset renders the version's default:
   * traces on v1, observations by level on v2.
   */
  chart?: "traces" | "observations";
  actions?: DataCardActions;
  actionsForSelection?: PresetSelectionActions;
  className?: string;
  projectId: string;
  globalFilterState: FilterState;
  fromTimestamp: Date;
  toTimestamp: Date;
  agg: DashboardDateRangeAggregationOption;
  isLoading?: boolean;
  metricsVersion: ViewVersion;
  schedulerId?: string;
  syncId?: string;
  sync?: {
    activeKey: string | undefined;
    onActiveKeyChange: (key: string | undefined) => void;
  };
}) => {
  const isV2 = metricsVersion === "v2";
  const chart = requestedChart ?? (isV2 ? "observations" : "traces");

  // v2 has no traces view: traces are counted as distinct trace ids on
  // observations, per time bucket.
  const traceView = traceViewQuery({ metricsVersion, globalFilterState });
  const traceMetric = traceView.metrics[0] ?? {
    aggregation: "count",
    measure: "count",
  };
  const traceCountField = `${traceMetric.aggregation}_${traceMetric.measure}`;
  const tracesQuery: QueryType = {
    ...traceView,
    dimensions: [],
    timeDimension: {
      granularity:
        dashboardDateRangeAggregationSettings[agg].dateTrunc ?? "day",
    },
    fromTimestamp: fromTimestamp.toISOString(),
    toTimestamp: toTimestamp.toISOString(),
    orderBy: null,
  };

  const traces = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: tracesQuery,
      version: metricsVersion,
    },
    {
      trpc: {
        context: {
          skipBatch: true,
        },
      },
      queryId: `${schedulerId ?? "home:traces-time-series"}:traces`,
      enabled: !isLoading && chart === "traces",
    },
  );

  // Memoized on the raw query result so the reference is stable across the
  // dashboard scheduler's page re-renders — that's what lets the chart's
  // React.memo bail. (LFE-10549)
  const transformedTraces = useMemo(
    (): DataPoint[] =>
      traces.data
        ? traces.data.map((item) => ({
            time_dimension: new Date(
              typeof item.time_dimension === "number"
                ? item.time_dimension
                : String(item.time_dimension),
            ).toISOString(),
            dimension: "Traces",
            metric: Number(item[traceCountField]),
          }))
        : [],
    [traces.data, traceCountField],
  );

  const observationsQuery: QueryType = {
    view: "observations",
    dimensions: [{ field: "level" }],
    metrics: [{ measure: "count", aggregation: "count" }],
    filters: mapLegacyUiTableFilterToView("observations", globalFilterState),
    timeDimension: {
      granularity:
        dashboardDateRangeAggregationSettings[agg].dateTrunc ?? "day",
    },
    fromTimestamp: fromTimestamp.toISOString(),
    toTimestamp: toTimestamp.toISOString(),
    orderBy: null,
  };

  const observations = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: observationsQuery,
      version: metricsVersion,
    },
    {
      trpc: {
        context: {
          skipBatch: true,
        },
      },
      queryId: `${schedulerId ?? "home:traces-time-series"}:observations`,
      enabled: !isLoading && chart === "observations",
    },
  );

  const transformedObservations = useMemo(
    (): DataPoint[] =>
      observations.data
        ? observations.data.map((item) => ({
            time_dimension: new Date(
              typeof item.time_dimension === "number"
                ? item.time_dimension
                : String(item.time_dimension),
            ).toISOString(),
            dimension: item.level as string,
            metric: Number(item.count_count),
          }))
        : [],
    [observations.data],
  );

  const item =
    chart === "traces"
      ? ({
          title: "Traces by time",
          data: transformedTraces,
          isPending: traces.isPending,
          label: "Traces",
        } as const)
      : ({
          title: "Observations by level",
          data: transformedObservations,
          isPending: observations.isPending,
          label: "Observations",
        } as const);
  const chartData = item.data;

  return (
    <div className={className}>
      <WidgetChartCard
        chartType="LINE_TIME_SERIES"
        actions={actionsForSelection?.({}) ?? actions}
        title={item.title}
        content={(() => {
          if (isLoading || item.isPending)
            return { type: "loading", progress: { type: "spinner" } };
          if (
            isChartDataEmpty(chartData) ||
            chartData.every(
              (point) => point.metric === 0 || point.metric === null,
            )
          )
            return {
              type: "empty",
              description:
                "Traces contain details about LLM applications and can be created using the SDK.",
              href: "https://langfuse.com/docs/observability/overview",
            };
          return undefined;
        })()}
        data={chartData}
        label={item.label}
        // Record counts are additive across buckets. Distinct trace ids (v2)
        // are not: a trace spanning two buckets counts in both.
        legendSummary={chart === "traces" && isV2 ? "none" : "sum"}
        syncId={syncId}
        sync={sync}
        // Additive counts: a bucket without data honestly counts 0. (LFE-10694)
        missingValue="zero"
      />
    </div>
  );
};
