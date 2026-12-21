/* eslint-disable @repo/no-style-props */
import { type FilterState } from "@langfuse/shared";
import type { PresetSelectionActions } from "./home-preset-registry";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import {
  type DashboardDateRangeAggregationOption,
  dashboardDateRangeAggregationSettings,
} from "@/src/utils/date-range-utils";
import { useDashboardCardTabs } from "@/src/features/dashboard/hooks/useDashboardCardTabs";
import { dashboardQuery, type ViewVersion } from "@langfuse/shared/query";
import { mapLegacyUiTableFilterToView } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { isChartDataEmpty } from "@/src/features/widgets/chart-library/isChartDataEmpty";
import { type DataPoint } from "@/src/features/widgets/chart-library/chart-props";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { formatDashboardQueryError } from "@/src/features/dashboard/lib/formatDashboardError";
import { useMemo, useState } from "react";

export const TracesAndObservationsTimeSeriesCard = ({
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
  const [retryCount, setRetryCount] = useState(0);

  const tracesQuery = dashboardQuery(metricsVersion, "traces", {
    dimensions: [],
    metrics: [{ measure: "count", aggregation: "count" }],
    filters: mapLegacyUiTableFilterToView("traces", globalFilterState),
    timeDimension: {
      granularity:
        dashboardDateRangeAggregationSettings[agg].dateTrunc ?? "day",
    },
    fromTimestamp: fromTimestamp.toISOString(),
    toTimestamp: toTimestamp.toISOString(),
    orderBy: null,
  });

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
      meta: { silentAllErrors: true },
      refreshKey: retryCount,
      queryId: `${schedulerId ?? "home:traces-time-series"}:traces`,
      enabled: !isLoading && !isV2,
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
            metric: Number(item.count_count),
          }))
        : [],
    [traces.data],
  );

  const total = traces.data?.reduce((acc, item) => {
    return acc + Number(item.count_count);
  }, 0);

  const observationsQuery = dashboardQuery(metricsVersion, "observations", {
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
  });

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
      meta: { silentAllErrors: true },
      refreshKey: retryCount,
      queryId: `${schedulerId ?? "home:traces-time-series"}:observations`,
      enabled: !isLoading,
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

  const totalObservations = observations.data?.reduce((acc, item) => {
    return acc + Number(item.count_count);
  }, 0);

  const data = isV2
    ? ([
        {
          tabTitle: "Observations by Level",
          data: transformedObservations,
          totalMetric: totalObservations,
          metricDescription: `Observations tracked`,
          chartMetricLabel: "Observations",
        },
      ] as const)
    : ([
        {
          tabTitle: "Traces",
          data: transformedTraces,
          totalMetric: total,
          metricDescription: `Traces tracked`,
          chartMetricLabel: "Traces",
        },
        {
          tabTitle: "Observations by Level",
          data: transformedObservations,
          totalMetric: totalObservations,
          metricDescription: `Observations tracked`,
          chartMetricLabel: "Observations",
        },
      ] as const);

  const {
    selectedItem: item,
    selectedIndex,
    tabs,
  } = useDashboardCardTabs(data);
  const chartData = item.data;
  const activeQuery = !isV2 && selectedIndex === 0 ? traces : observations;
  const isActiveTabError = activeQuery.isError && !activeQuery.data;

  return (
    <div className={className}>
      <WidgetChartCard
        allowLogYAxis
        chartType="LINE_TIME_SERIES"
        actions={actionsForSelection?.({ activeTab: tabs.value }) ?? actions}
        title={isV2 ? "Observations by time" : "Traces by time"}
        tabs={tabs}
        content={(() => {
          if (
            isLoading ||
            observations.isPending ||
            (!isV2 && traces.isPending)
          )
            return { type: "loading", progress: { type: "spinner" } };
          if (isActiveTabError)
            return {
              type: "error",
              title: "Couldn't load this chart",
              message: formatDashboardQueryError(
                activeQuery.errorCause ?? activeQuery.error,
              ),
              onRetry: () => setRetryCount((c) => c + 1),
            };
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
        metric={{
          description: item.metricDescription,
          value: item.totalMetric
            ? formatNumber(item.totalMetric, { notation: "compact" })
            : formatNumber(0, { notation: "compact" }),
        }}
        data={chartData}
        label={item.chartMetricLabel}
        // Counts are additive: the legend total reconciles with
        // the card headline. (LFE-10498)
        legendSummary="sum"
        syncId={syncId}
        sync={sync}
        // Additive counts: a bucket without data honestly counts 0. (LFE-10694)
        missingValue="zero"
      />
    </div>
  );
};
