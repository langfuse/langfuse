/* eslint-disable @repo/no-style-props */
import { type FilterState, getGenerationLikeTypes } from "@langfuse/shared";
import {
  extractTimeSeriesData,
  fillMissingValuesAndTransform,
} from "@/src/features/dashboard/components/hooks";
import type { PresetSelectionActions } from "./home-preset-registry";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import {
  type DashboardDateRangeAggregationOption,
  dashboardDateRangeAggregationSettings,
} from "@/src/utils/date-range-utils";
import { useModelSelection } from "@/src/features/dashboard/hooks/useModelSelection";
import { type QueryType, type ViewVersion } from "@langfuse/shared/query";
import { mapLegacyUiTableFilterToView } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import type { DatabaseRow } from "@/src/server/api/services/sqlInterface";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { timeSeriesToDataPoints } from "@/src/features/dashboard/lib/chart-data-adapters";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { useMemo } from "react";

export type LatencyPercentile = "p50" | "p75" | "p90" | "p95" | "p99";

export const GenerationLatencyCard = ({
  percentile = "p50",
  actions,
  actionsForSelection,
  className,
  projectId,
  globalFilterState,
  agg,
  fromTimestamp,
  toTimestamp,
  isLoading = false,
  metricsVersion,
  schedulerId,
  syncId,
  sync,
}: {
  /** Which single percentile the card charts. */
  percentile?: LatencyPercentile;
  actions?: DataCardActions;
  actionsForSelection?: PresetSelectionActions;
  className?: string;
  projectId: string;
  globalFilterState: FilterState;
  agg: DashboardDateRangeAggregationOption;
  fromTimestamp: Date;
  toTimestamp: Date;
  isLoading?: boolean;
  metricsVersion: ViewVersion;
  schedulerId?: string;
  syncId?: string;
  sync?: {
    activeKey: string | undefined;
    onActiveKeyChange: (key: string | undefined) => void;
  };
}) => {
  const {
    allModels,
    selectedModels,
    isPending: modelsPending,
  } = useModelSelection(
    projectId,
    globalFilterState,
    fromTimestamp,
    toTimestamp,
    metricsVersion,
    {
      enabled: !isLoading,
      queryId: `${schedulerId ?? "home:generation-latency"}:all-models`,
    },
  );
  const hasModelSelection = selectedModels.length > 0 && allModels.length > 0;
  const isLatencyEnabled = !isLoading && hasModelSelection;

  const latenciesQuery: QueryType = {
    view: "observations",
    dimensions: [{ field: "providedModelName" }],
    metrics: [{ measure: "latency", aggregation: percentile }],
    filters: [
      ...mapLegacyUiTableFilterToView("observations", globalFilterState),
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
  };

  const latencies = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: latenciesQuery,
      version: metricsVersion,
    },
    {
      enabled: isLatencyEnabled,
      trpc: {
        context: {
          skipBatch: true,
        },
      },
      queryId: `${schedulerId ?? "home:generation-latency"}:latencies`,
      priority: 1001,
    },
  );

  // Memoized on the raw query result + model selection so the series ref is
  // stable across the scheduler's page re-renders (lets the chart memo bail).
  const chartData = useMemo(
    () =>
      timeSeriesToDataPoints(
        latencies.data && selectedModels.length > 0
          ? fillMissingValuesAndTransform(
              extractTimeSeriesData(
                latencies.data as DatabaseRow[],
                "time_dimension",
                [
                  {
                    uniqueIdentifierColumns: [
                      { accessor: "providedModelName" },
                    ],
                    valueColumn: `${percentile}_latency`,
                  },
                ],
              ),
              selectedModels,
              // A latency percentile has no honest value on a bucket without
              // generations — gap the line, don't fabricate a 0. (LFE-10694)
              "gap",
            )
          : [],
      ),
    [latencies.data, selectedModels, percentile],
  );

  return (
    <div className={className}>
      <WidgetChartCard
        chartType="LINE_TIME_SERIES"
        actions={actionsForSelection?.({ models: selectedModels }) ?? actions}
        title={`Model latency ${percentile}`}
        description="Latencies (seconds) per LLM generation"
        content={
          isLoading ||
          modelsPending ||
          (latencies.isPending && selectedModels.length > 0)
            ? { type: "loading", progress: { type: "spinner" } }
            : undefined
        }
        data={chartData}
        label="Latency"
        unit="milliseconds"
        syncId={syncId}
        sync={sync}
        missingValue="gap"
      />
    </div>
  );
};
