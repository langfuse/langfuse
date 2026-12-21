import type { PresetSelectionActions } from "./home-preset-registry";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import {
  extractTimeSeriesData,
  fillMissingValuesAndTransform,
} from "@/src/features/dashboard/components/hooks";
import { useDashboardCardTabs } from "@/src/features/dashboard/hooks/useDashboardCardTabs";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { api } from "@/src/utils/api";
import {
  type DashboardDateRangeAggregationOption,
  dashboardDateRangeAggregationSettings,
} from "@/src/utils/date-range-utils";
import { type FilterState, getGenerationLikeTypes } from "@langfuse/shared";
import { useModelSelection } from "@/src/features/dashboard/hooks/useModelSelection";
import { dashboardQuery, type ViewVersion } from "@langfuse/shared/query";
import { mapLegacyUiTableFilterToView } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { type DatabaseRow } from "@/src/server/api/services/sqlInterface";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { timeSeriesToDataPoints } from "@/src/features/dashboard/lib/chart-data-adapters";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { formatDashboardQueryError } from "@/src/features/dashboard/lib/formatDashboardError";
import { useMemo, useState } from "react";

export const ModelUsageCard = ({
  actions,
  actionsForSelection,
  fillHeight = false,
  projectId,
  globalFilterState,
  agg,
  fromTimestamp,
  toTimestamp,
  userAndEnvFilterState,
  isLoading = false,
  metricsVersion,
  schedulerId,
  syncId,
  sync,
}: {
  actions?: DataCardActions;
  actionsForSelection?: PresetSelectionActions;
  /** When true, the card fills the grid cell height (home preset `h-full` layout). */
  fillHeight?: boolean;
  projectId: string;
  globalFilterState: FilterState;
  agg: DashboardDateRangeAggregationOption;
  fromTimestamp: Date;
  toTimestamp: Date;
  userAndEnvFilterState: FilterState;
  isLoading?: boolean;
  metricsVersion: ViewVersion;
  schedulerId?: string;
  syncId?: string;
  sync?: {
    activeKey: string | undefined;
    onActiveKeyChange: (key: string | undefined) => void;
  };
}) => {
  const [retryCount, setRetryCount] = useState(0);
  const {
    allModels,
    hasModelsData,
    selectedModels,
    setSelectedModels,
    isPending: modelsPending,
    isError: modelsError,
    error: modelsErrorValue,
  } = useModelSelection(
    projectId,
    userAndEnvFilterState,
    fromTimestamp,
    toTimestamp,
    metricsVersion,
    {
      enabled: !isLoading,
      queryId: `${schedulerId ?? "home:model-usage"}:all-models`,
      refreshKey: retryCount,
    },
  );
  const hasModelSelection = selectedModels.length > 0 && allModels.length > 0;
  const isModelUsageEnabled = !isLoading && hasModelSelection;

  const modelUsageQuery = dashboardQuery(metricsVersion, "observations", {
    dimensions: [{ field: "providedModelName" }],
    metrics: [
      { measure: "totalCost", aggregation: "sum" },
      { measure: "totalTokens", aggregation: "sum" },
    ],
    filters: [
      ...mapLegacyUiTableFilterToView("observations", userAndEnvFilterState),
      {
        column: "type",
        operator: "any of",
        value: getGenerationLikeTypes(),
        type: "stringOptions",
      },
      {
        column: "providedModelName",
        operator: "any of",
        value: selectedModels,
        type: "stringOptions",
      },
    ],
    timeDimension: {
      granularity:
        dashboardDateRangeAggregationSettings[agg].dateTrunc ?? "day",
    },
    fromTimestamp: fromTimestamp.toISOString(),
    toTimestamp: toTimestamp.toISOString(),
    orderBy: null,
  });

  const queryResult = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: modelUsageQuery,
      version: metricsVersion,
    },
    {
      enabled: isModelUsageEnabled,
      meta: { silentAllErrors: true },
      refreshKey: retryCount,
      trpc: {
        context: {
          skipBatch: true,
        },
      },
      queryId: `${schedulerId ?? "home:model-usage"}:timeseries`,
      priority: 1001,
    },
  );

  const queryCostByType = api.dashboard.chart.useQuery(
    {
      projectId,
      from: "traces_observations",
      select: [
        { column: "totalTokens", agg: "SUM" },
        { column: "calculatedTotalCost", agg: "SUM" },
        { column: "model" },
      ],
      filter: [
        ...globalFilterState,
        {
          type: "stringOptions",
          column: "type",
          operator: "any of",
          value: getGenerationLikeTypes(),
        },
        {
          type: "stringOptions",
          column: "model",
          operator: "any of",
          value: selectedModels,
        } as const,
      ],
      groupBy: [
        {
          type: "datetime",
          column: "startTime",
          temporalUnit:
            dashboardDateRangeAggregationSettings[agg].dateTrunc ?? "day",
        },
        {
          type: "string",
          column: "model",
        },
      ],
      orderBy: [
        { column: "calculatedTotalCost", direction: "DESC", agg: "SUM" },
      ],
      queryName: "observations-cost-by-type-timeseries",
      version: metricsVersion,
    },
    {
      enabled: isModelUsageEnabled,
      meta: { silentAllErrors: true },
      trpc: {
        context: {
          skipBatch: true,
        },
      },
    },
  );

  const queryUsageByType = api.dashboard.chart.useQuery(
    {
      projectId,
      from: "traces_observations",
      select: [
        { column: "totalTokens", agg: "SUM" },
        { column: "calculatedTotalCost", agg: "SUM" },
        { column: "model" },
      ],
      filter: [
        ...globalFilterState,
        {
          type: "stringOptions",
          column: "type",
          operator: "any of",
          value: getGenerationLikeTypes(),
        },
        {
          type: "stringOptions",
          column: "model",
          operator: "any of",
          value: selectedModels,
        } as const,
      ],
      groupBy: [
        {
          type: "datetime",
          column: "startTime",
          temporalUnit:
            dashboardDateRangeAggregationSettings[agg].dateTrunc ?? "day",
        },
        {
          type: "string",
          column: "model",
        },
      ],
      orderBy: [{ column: "totalTokens", direction: "DESC", agg: "SUM" }],
      queryName: "observations-usage-by-type-timeseries",
      version: metricsVersion,
    },
    {
      enabled: isModelUsageEnabled,
      meta: { silentAllErrors: true },
      trpc: {
        context: {
          skipBatch: true,
        },
      },
    },
  );

  // Each series is memoized on its raw query result (+ model selection) so the
  // reference stays stable across the scheduler's page re-renders — that's what
  // lets the chart's React.memo bail. (LFE-10549)
  const costByType = useMemo(
    () =>
      queryCostByType.data && allModels.length > 0
        ? fillMissingValuesAndTransform(
            extractTimeSeriesData(queryCostByType.data, "intervalStart", [
              {
                uniqueIdentifierColumns: [{ accessor: "key" }],
                valueColumn: "sum",
              },
            ]),
            [],
          )
        : [],
    [queryCostByType.data, allModels],
  );

  const unitsByType = useMemo(
    () =>
      queryUsageByType.data && allModels.length > 0
        ? fillMissingValuesAndTransform(
            extractTimeSeriesData(queryUsageByType.data, "intervalStart", [
              {
                uniqueIdentifierColumns: [{ accessor: "key" }],
                valueColumn: "sum",
              },
            ]),
            [],
          )
        : [],
    [queryUsageByType.data, allModels],
  );

  const unitsByModel = useMemo(
    () =>
      queryResult.data && allModels.length > 0
        ? fillMissingValuesAndTransform(
            extractTimeSeriesData(
              queryResult.data as DatabaseRow[],
              "time_dimension",
              [
                {
                  uniqueIdentifierColumns: [{ accessor: "providedModelName" }],
                  valueColumn: "sum_totalTokens",
                },
              ],
            ),
            selectedModels,
          )
        : [],
    [queryResult.data, allModels, selectedModels],
  );

  const costByModel = useMemo(
    () =>
      queryResult.data && allModels.length > 0
        ? fillMissingValuesAndTransform(
            extractTimeSeriesData(
              queryResult.data as DatabaseRow[],
              "time_dimension",
              [
                {
                  uniqueIdentifierColumns: [{ accessor: "providedModelName" }],
                  valueColumn: "sum_totalCost",
                },
              ],
            ),
            selectedModels,
          )
        : [],
    [queryResult.data, allModels, selectedModels],
  );

  const totalCost = queryResult.data?.reduce(
    (acc, curr) =>
      acc +
      (!isNaN(Number(curr.sum_totalCost)) ? Number(curr.sum_totalCost) : 0),
    0,
  );

  const totalTokens = queryResult.data?.reduce(
    (acc, curr) =>
      acc +
      (!isNaN(Number(curr.sum_totalTokens)) ? Number(curr.sum_totalTokens) : 0),
    0,
  );

  const data = [
    {
      tabTitle: "Cost by model",
      data: costByModel,
      totalMetric: formatUsd(totalCost, { style: "adaptive" }),
      metricDescription: `Cost`,
      chartMetricLabel: "USD",
      chartUnit: "USD",
    },
    {
      tabTitle: "Cost by type",
      data: costByType,
      totalMetric: formatUsd(totalCost, { style: "adaptive" }),
      metricDescription: `Cost`,
      chartMetricLabel: "USD",
      chartUnit: "USD",
    },
    {
      tabTitle: "Usage by model",
      data: unitsByModel,
      totalMetric: totalTokens
        ? formatNumber(totalTokens, { notation: "compact" })
        : formatNumber(0, { notation: "compact" }),
      metricDescription: `Units`,
      chartMetricLabel: "Tokens",
      chartUnit: "tokens",
    },
    {
      tabTitle: "Usage by type",
      data: unitsByType,
      totalMetric: totalTokens
        ? formatNumber(totalTokens, { notation: "compact" })
        : formatNumber(0, { notation: "compact" }),
      metricDescription: `Units`,
      chartMetricLabel: "Tokens",
      chartUnit: "tokens",
    },
  ] as const;

  const {
    selectedItem: item,
    selectedIndex,
    tabs,
  } = useDashboardCardTabs(data);
  const chartData = useMemo(
    () => timeSeriesToDataPoints(item.data),
    [item.data],
  );

  const hasModelsError = modelsError && !hasModelsData;
  const activeTabError = (() => {
    if (hasModelsError) return modelsErrorValue;
    if (selectedIndex === 1) {
      return queryCostByType.isError && !queryCostByType.data
        ? queryCostByType.error
        : null;
    }
    if (selectedIndex === 3) {
      return queryUsageByType.isError && !queryUsageByType.data
        ? queryUsageByType.error
        : null;
    }
    return queryResult.isError && !queryResult.data
      ? (queryResult.errorCause ?? queryResult.error)
      : null;
  })();
  const isActiveTabError = (() => {
    if (hasModelsError) return true;
    if (selectedIndex === 1)
      return queryCostByType.isError && !queryCostByType.data;
    if (selectedIndex === 3)
      return queryUsageByType.isError && !queryUsageByType.data;
    return queryResult.isError && !queryResult.data;
  })();

  const handleRetry = () => {
    if (
      hasModelsError ||
      (queryResult.isError && !queryResult.data) ||
      (selectedIndex !== 1 && selectedIndex !== 3)
    ) {
      setRetryCount((c) => c + 1);
    }
    if (selectedIndex === 1 && queryCostByType.isError) {
      queryCostByType.refetch();
    }
    if (selectedIndex === 3 && queryUsageByType.isError) {
      queryUsageByType.refetch();
    }
  };

  return (
    <div className={fillHeight ? "h-full" : "min-h-full"}>
      <WidgetChartCard
        allowLogYAxis
        chartType="LINE_TIME_SERIES"
        actions={
          actionsForSelection?.({
            models: selectedModels,
            activeTab: tabs.value,
          }) ?? actions
        }
        title="Model Usage"
        tabs={tabs}
        content={(() => {
          if (
            isLoading ||
            modelsPending ||
            (queryResult.isPending && selectedModels.length > 0)
          )
            return { type: "loading", progress: { type: "spinner" } };
          if (isActiveTabError)
            return {
              type: "error",
              title: "Couldn't load model usage",
              message: formatDashboardQueryError(activeTabError),
              onRetry: handleRetry,
            };
          return undefined;
        })()}
        controls={[
          {
            type: "multiselect",
            id: "models",
            label: "Models",
            value: selectedModels,
            options: allModels.map(({ model }) => ({
              value: model,
              label: model || "none",
            })),
            onValueChange: setSelectedModels,
            placeholder: "Select models",
            searchPlaceholder: "Search models...",
            emptyMessage: "No model found.",
            selectAllLabel: "Select All",
          },
        ]}
        metric={
          queryResult.isError && !queryResult.data
            ? undefined
            : {
                value: item.totalMetric,
                description: item.metricDescription,
              }
        }
        data={chartData}
        label={item.chartMetricLabel}
        unit={item.chartUnit}
        // Token/cost totals are additive sums. (LFE-10498)
        legendSummary="sum"
        syncId={syncId}
        sync={sync}
        // Additive sums: a bucket without data honestly sums to 0. (LFE-10694)
        missingValue="zero"
      />
    </div>
  );
};
