import { useState } from "react";
import { ArrowUpRight, RefreshCw } from "@langfuse/icons";
import {
  type AbsoluteTimeRange,
  type FilterState,
  type TracingSearchType,
} from "@langfuse/shared";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { DataCard } from "@/src/components/design-system/DataCard/DataCard";
import { useAgentRunSummary } from "../hooks/useAgentRunSummary";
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
      agentScope: { name: props.name },
      query: agentQuery(props.range, recipe, props.filters),
      version: "v2",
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
  query: Pick<
    ReturnType<typeof useAgentWidget>,
    "isError" | "isPending" | "retry"
  >,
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
      row[field] === null || row[field] === undefined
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
  const summary = useAgentRunSummary(context);
  const activity = useAgentWidget(context, "activity");
  const runs = useAgentWidget(context, "runs");
  const cost = useAgentWidget(context, "cost");
  const modelCalls = useAgentWidget(context, "modelCalls");
  const activityRows = activity.data ?? [];
  const runRows = runs.data ?? [];
  // The category exists only when that cost entry was recorded, including zero.
  const costRows = (cost.data ?? []).filter((row) => row.costType === "total");
  const observations = sum(activityRows, "count_count");
  const runCount = sum(runRows, "count_count");
  const recordedModelCalls = sum(costRows, "count_count");
  const allModelCalls = sum(modelCalls.data ?? [], "count_count");
  const spend = sum(costRows, "sum_costByType");
  const costCoverage = (() => {
    if (unsupported) return "These filters need the observation table.";
    if (
      cost.isSuccess &&
      modelCalls.isSuccess &&
      allModelCalls >= recordedModelCalls
    )
      return (
        "Recorded totals: " +
        compactNumberFormatter(recordedModelCalls) +
        " of " +
        compactNumberFormatter(allModelCalls) +
        " named generations"
      );
    if (cost.isPending || modelCalls.isPending)
      return "Recorded-total coverage is loading.";
    return "Recorded-total coverage is unavailable.";
  })();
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
          message: "No recorded starts",
          description: "Named observations may still contribute inferred runs.",
        }
      : undefined);
  const costContent =
    queryContent(cost, unsupported) ??
    (recordedModelCalls === 0
      ? {
          type: "empty" as const,
          message: "Recorded cost unavailable",
          description: "No matching generations have a recorded total cost.",
        }
      : undefined);
  return (
    <div className="ph-no-capture flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="h-72">
          <DataCard
            title="Agent runs"
            description={
              summary.data
                ? compactNumberFormatter(summary.data.recordedStarts) +
                  " recorded starts · ≈ " +
                  compactNumberFormatter(summary.data.inferredRuns) +
                  " inferred from traces"
                : "Recorded starts and inferred runs"
            }
            badge={{
              text: "Estimate",
              description:
                "Recorded starts, plus one inferred run per trace without a recorded start. Trace counts are estimated.",
            }}
            actions={actions("runs", "View agent runs")}
            content={
              queryContent(summary, false) ?? {
                type: "number",
                value: summary.data?.total ?? 0,
                valueFormatter: (value) => ({
                  prefix: "≈ ",
                  main: compactNumberFormatter(value),
                }),
              }
            }
          />
        </div>
        <div className="h-72">
          <WidgetChartCard
            title="Recorded starts"
            description="Inferred runs are excluded from this chart."
            chartType="BAR_TIME_SERIES"
            data={series(runRows, "count_count", "Recorded starts")}
            label="Recorded starts"
            missingValue="zero"
            content={runContent}
            metric={
              runs.isSuccess
                ? { value: compactNumberFormatter(runCount) }
                : undefined
            }
            actions={actions("runs", "View recorded starts")}
          />
        </div>
        <div className="h-72">
          <WidgetChartCard
            title="Observations"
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
            title="Recorded generation cost"
            description={costCoverage}
            chartType="LINE_TIME_SERIES"
            data={costRows.map((row) => ({
              time_dimension: String(row.time_dimension),
              dimension: "Recorded cost",
              metric: Number(row.sum_costByType ?? 0),
            }))}
            label="Recorded cost"
            unit="USD"
            missingValue="gap"
            content={costContent}
            metric={
              cost.isSuccess && recordedModelCalls > 0
                ? {
                    value: costFormatter(spend),
                    description:
                      "Only GENERATION observations with this agent name are included.",
                  }
                : undefined
            }
            actions={{
              buttons: [
                ...actions(
                  "observations",
                  "View matching generations",
                  AGENT_MODEL_FILTER,
                ).buttons,
                ...(modelCalls.isError
                  ? [
                      {
                        id: "retry-coverage",
                        label: "Retry coverage count",
                        icon: RefreshCw,
                        onClick: modelCalls.retry,
                      },
                    ]
                  : []),
              ],
            }}
          />
        </div>
      </div>
    </div>
  );
}
