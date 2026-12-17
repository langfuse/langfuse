import { useState } from "react";
import { type FilterState } from "@langfuse/shared";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { type ViewVersion } from "@langfuse/shared/query";
import { formatMetric } from "@/src/features/widgets/chart-library/utils";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { type DataPoint } from "@/src/features/widgets/chart-library/chart-props";
import { traceViewQuery } from "@/src/features/dashboard/lib/dashboard-utils";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { formatDashboardQueryError } from "@/src/features/dashboard/lib/formatDashboardError";
// Cap on bars fetched and rendered; the top list scrolls within the tile when
// they don't all fit.
const MAX_BARS = 20;

export const TracesBarListCard = ({
  actions,
  fillHeight = false,
  projectId,
  globalFilterState,
  fromTimestamp,
  toTimestamp,
  isLoading = false,
  metricsVersion,
  schedulerId,
}: {
  actions?: DataCardActions;
  /** When true, the card fills the grid cell height (home preset `h-full` layout). */
  fillHeight?: boolean;
  projectId: string;
  globalFilterState: FilterState;
  fromTimestamp: Date;
  toTimestamp: Date;
  isLoading?: boolean;
  metricsVersion: ViewVersion;
  schedulerId?: string;
}) => {
  const isV2 = metricsVersion === "v2";
  const traceNameField = isV2 ? "traceName" : "name";
  const countField = isV2 ? "uniq_traceId" : "count_count";
  const [retryCount, setRetryCount] = useState(0);

  // Total traces query using executeQuery
  const totalTracesQuery = traceViewQuery({
    metricsVersion,
    globalFilterState,
    query: {
      dimensions: [],
      timeDimension: null,
      fromTimestamp: fromTimestamp.toISOString(),
      toTimestamp: toTimestamp.toISOString(),
      orderBy: null,
    },
  });

  const totalTraces = useScheduledDashboardExecuteQuery(
    {
      projectId,
      query: totalTracesQuery,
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
      queryId: `${schedulerId ?? "home:traces"}:total`,
      enabled: !isLoading,
    },
  );

  // Traces grouped by name query using executeQuery
  const tracesQuery = traceViewQuery({
    metricsVersion,
    globalFilterState,
    groupedByName: true,
    query: {
      dimensions: [],
      timeDimension: null,
      fromTimestamp: fromTimestamp.toISOString(),
      toTimestamp: toTimestamp.toISOString(),
      orderBy: [{ field: countField, direction: "desc" }],
      chartConfig: { type: "table", row_limit: MAX_BARS },
    },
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
      queryId: `${schedulerId ?? "home:traces"}:grouped`,
      enabled: !isLoading,
    },
  );

  const transformedTraces: DataPoint[] =
    traces.data?.map((item) => {
      return {
        dimension: item[traceNameField]
          ? (item[traceNameField] as string)
          : "Unknown",
        metric: Number(item[countField]),
        time_dimension: undefined,
      };
    }) ?? [];

  return (
    <div className={fillHeight ? "h-full" : "min-h-full"}>
      <WidgetChartCard
        chartType="HORIZONTAL_BAR"
        actions={actions}
        title="Traces"
        description={null}
        content={(() => {
          if (isLoading || traces.isPending || totalTraces.isPending)
            return { type: "loading", progress: { type: "spinner" } };
          const hasTracesError = traces.isError && !traces.data;
          const hasTotalError = totalTraces.isError && !totalTraces.data;
          if (hasTracesError || hasTotalError)
            return {
              type: "error",
              title: "Couldn't load this chart",
              message: formatDashboardQueryError(
                hasTracesError
                  ? (traces.errorCause ?? traces.error)
                  : (totalTraces.errorCause ?? totalTraces.error),
              ),
              onRetry: () => setRetryCount((c) => c + 1),
            };
          if (transformedTraces.length === 0)
            return {
              type: "empty",
              description:
                "Traces contain details about LLM applications and can be created using the SDK.",
              href: "https://langfuse.com/docs/get-started",
            };
          return undefined;
        })()}
        metric={{
          value: formatNumber(
            totalTraces.data?.[0]?.[countField]
              ? Number(totalTraces.data[0][countField])
              : 0,
            { notation: "compact" },
          ),
          description: "Total traces tracked",
        }}
        data={transformedTraces}
        rowLimit={MAX_BARS}
        label="Traces"
        unit="traces"
        metricFormatter={(value) => formatMetric(value, { style: "full" })}
      />
    </div>
  );
};
