import { useState } from "react";
import { ArrowUpRight } from "@langfuse/icons";
import {
  type AbsoluteTimeRange,
  type FilterState,
  type TracingSearchType,
} from "@langfuse/shared";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { DataCard } from "@/src/components/design-system/DataCard/DataCard";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { compactNumberFormatter, costFormatter } from "@/src/utils/numbers";
import {
  AGENT_MODEL_FILTER,
  type AgentRecipe,
  agentQuery,
} from "../lib/agentQueries";

type AgentDashboardProps = {
  projectId: string;
  name: string;
  range: AbsoluteTimeRange;
  filters: FilterState;
  searchQuery: string | null;
  searchType: TracingSearchType[];
  unsupported: boolean;
  onOpenRows: (tab: "runs" | "observations", extraFilters: FilterState) => void;
};

function useAgentWidget(
  props: Pick<
    AgentDashboardProps,
    | "projectId"
    | "name"
    | "range"
    | "filters"
    | "searchQuery"
    | "searchType"
    | "unsupported"
  >,
  recipe: AgentRecipe,
) {
  const [attempt, setAttempt] = useState(0);
  const query = useScheduledDashboardExecuteQuery(
    {
      projectId: props.projectId,
      agentScope: {
        name: props.name,
        ...(recipe === "runs" ? { kind: "runs" as const } : {}),
      },
      query: agentQuery(props.range, recipe, props.filters),
      version: "v2",
      searchQuery: props.searchQuery ?? undefined,
      searchType: props.searchType,
    },
    {
      queryId: "agents:" + recipe,
      enabled: !props.unsupported,
      refreshKey: attempt,
      retry: 1,
      trpc: { context: { skipBatch: true } },
    },
  );
  return { ...query, retry: () => setAttempt(attempt + 1) };
}

function queryContent(
  query: ReturnType<typeof useAgentWidget>,
  unsupported: boolean,
) {
  if (unsupported)
    return {
      type: "empty" as const,
      message: "Filters need the table",
      description:
        "These filters cannot be charted. Open Observations to see the matching rows.",
    };
  if (query.isError)
    return {
      type: "error" as const,
      message: "This widget could not load.",
      onRetry: query.retry,
    };
  if (query.isPending)
    return { type: "loading" as const, progress: { type: "spinner" as const } };
  return undefined;
}

const sum = (rows: Record<string, unknown>[], field: string) =>
  rows.reduce((total, row) => total + Number(row[field] ?? 0), 0);
const series = (
  rows: Record<string, unknown>[],
  field: string,
  label: string,
) =>
  rows.map((row) => ({
    time_dimension: String(row.time_dimension),
    dimension: label,
    metric:
      row[field] === null ||
      row[field] === undefined ||
      (field === "p50_latency" && Number(row.count_count ?? 0) === 0)
        ? null
        : Number(row[field]),
  }));

export function AgentDashboard({
  projectId,
  name,
  range,
  filters,
  searchQuery,
  searchType,
  unsupported,
  onOpenRows,
}: AgentDashboardProps) {
  const context = {
    projectId,
    name,
    range,
    filters,
    searchQuery,
    searchType,
    unsupported,
  };
  const activity = useAgentWidget(context, "activity");
  const runs = useAgentWidget(context, "runs");
  const cost = useAgentWidget(context, "cost");
  const models = useAgentWidget(context, "models");
  const activityRows = activity.data ?? [];
  const runRows = runs.data ?? [];
  const costRows = cost.data ?? [];
  const observations = sum(activityRows, "count_count");
  const runCount = sum(runRows, "count_count");
  const priced = sum(costRows, "sum_pricedObservationCount");
  const modelCalls = sum(costRows, "count_count");
  const spend = sum(costRows, "sum_totalCost");
  const actions = (
    tab: "runs" | "observations",
    label: string,
    extraFilters: FilterState = [],
  ) => ({
    buttons: [
      {
        id: "rows",
        label,
        icon: ArrowUpRight,
        onClick: () => onOpenRows(tab, extraFilters),
      },
    ],
  });
  const runContent =
    queryContent(runs, unsupported) ??
    (runCount === 0
      ? {
          type: "empty" as const,
          message: "No verified runs",
          description:
            "No supported execution boundary was recorded in this period.",
        }
      : undefined);
  const costContent =
    queryContent(cost, unsupported) ??
    (priced === 0
      ? {
          type: "empty" as const,
          message: "Recorded cost unavailable",
          description: "No priced matching model calls in this period.",
        }
      : undefined);
  return (
    <div className="ph-no-capture flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="h-72">
          <WidgetChartCard
            title="Observation activity"
            chartType="BAR_TIME_SERIES"
            data={series(activityRows, "count_count", "Observations")}
            label="Observations"
            missingValue="zero"
            content={queryContent(activity, unsupported)}
            metric={
              activity.isSuccess
                ? { value: compactNumberFormatter(observations) }
                : undefined
            }
            actions={actions("observations", "View matching observations")}
          />
        </div>
        <div className="h-72">
          <WidgetChartCard
            title="Verified runs"
            chartType="BAR_TIME_SERIES"
            data={series(runRows, "count_count", "Runs")}
            label="Runs"
            missingValue="zero"
            content={runContent}
            metric={
              runs.isSuccess
                ? { value: compactNumberFormatter(runCount) }
                : undefined
            }
            actions={actions("runs", "View verified runs")}
          />
        </div>
        <div className="h-72">
          <WidgetChartCard
            title="Run duration (median)"
            chartType="LINE_TIME_SERIES"
            data={series(runRows, "p50_latency", "Duration")}
            label="Duration"
            unit="milliseconds"
            missingValue="gap"
            content={runContent}
            actions={actions("runs", "View verified runs")}
          />
        </div>
        <div className="h-72">
          <WidgetChartCard
            title="Recorded model cost"
            description={
              priced > 0
                ? "Recorded on " +
                  compactNumberFormatter(priced) +
                  " of " +
                  compactNumberFormatter(modelCalls) +
                  " matching model calls"
                : undefined
            }
            chartType="LINE_TIME_SERIES"
            data={costRows.map((row) => ({
              time_dimension: String(row.time_dimension),
              dimension: "Recorded cost",
              metric:
                Number(row.sum_pricedObservationCount) > 0
                  ? Number(row.sum_totalCost ?? 0)
                  : null,
            }))}
            label="Recorded cost"
            unit="USD"
            missingValue="gap"
            content={costContent}
            metric={
              cost.isSuccess && priced > 0
                ? { value: costFormatter(spend) }
                : undefined
            }
            actions={actions(
              "observations",
              "View matching model calls",
              AGENT_MODEL_FILTER,
            )}
          />
        </div>
      </div>
      <div className="min-h-52 shrink-0">
        <DataCard
          title="Models"
          badge={{
            text: "Top 20",
            description:
              "Matching model groups ordered by recorded cost. Unknown prices are unavailable.",
          }}
          actions={actions(
            "observations",
            "View matching model calls",
            AGENT_MODEL_FILTER,
          )}
          content={
            queryContent(models, unsupported) ??
            ((models.data?.length ?? 0) === 0
              ? { type: "empty", message: "No matching model calls" }
              : {
                  type: "table",
                  columns: [
                    { id: "model", label: "Model" },
                    { id: "calls", label: "Calls", align: "right" },
                    { id: "coverage", label: "Priced calls", align: "right" },
                    { id: "cost", label: "Recorded cost", align: "right" },
                  ],
                  rows: (models.data ?? []).map((row, index) => ({
                    id: String(index),
                    cells: [
                      {
                        columnId: "model",
                        value: String(row.providedModelName || "No model name"),
                      },
                      {
                        columnId: "calls",
                        value: compactNumberFormatter(
                          Number(row.count_count ?? 0),
                        ),
                      },
                      {
                        columnId: "coverage",
                        value: compactNumberFormatter(
                          Number(row.sum_pricedObservationCount ?? 0),
                        ),
                      },
                      {
                        columnId: "cost",
                        value:
                          Number(row.sum_pricedObservationCount ?? 0) > 0
                            ? costFormatter(Number(row.sum_totalCost ?? 0))
                            : "Unavailable",
                      },
                    ],
                  })),
                })
          }
        />
      </div>
    </div>
  );
}
