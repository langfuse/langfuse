import { type FilterState } from "@langfuse/shared";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { compactNumberFormatter } from "@/src/utils/numbers";
import { type ViewVersion } from "@langfuse/shared/query";
import { formatMetric } from "@/src/features/widgets/chart-library/utils";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { type DataPoint } from "@/src/features/widgets/chart-library/chart-props";
import {
  HOME_CARD_ROW_LIMIT,
  homeTotalTracesQuery,
  homeTraceFields,
  homeTracesByNameQuery,
} from "@/src/features/dashboard/lib/homeCardQueries";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";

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
  const { name: traceNameField, count: countField } =
    homeTraceFields(metricsVersion);
  const scope = {
    metricsVersion,
    globalFilterState,
    fromTimestamp,
    toTimestamp,
  };

  // Total traces query using executeQuery
  const totalTracesQuery = homeTotalTracesQuery(scope);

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
      queryId: `${schedulerId ?? "home:traces"}:total`,
      enabled: !isLoading,
    },
  );

  // Traces grouped by name query using executeQuery. The top list scrolls
  // within the tile when the fetched bars don't all fit.
  const tracesQuery = homeTracesByNameQuery(scope);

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
          value: compactNumberFormatter(
            totalTraces.data?.[0]?.[countField]
              ? Number(totalTraces.data[0][countField])
              : 0,
          ),
          description: "Total traces tracked",
        }}
        data={transformedTraces}
        rowLimit={HOME_CARD_ROW_LIMIT}
        label="Traces"
        unit="traces"
        metricFormatter={(value) => formatMetric(value, { style: "full" })}
      />
    </div>
  );
};
