import { useMemo, useState } from "react";
import { ArrowUpRight } from "@langfuse/icons";
import {
  type AbsoluteTimeRange,
  type FilterState,
  type TracingSearchType,
} from "@langfuse/shared";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { useAgentRunSummary } from "../hooks/useAgentRunSummary";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { compactNumberFormatter } from "@/src/fns/formatting/compactNumberFormatter.pure";
import { costFormatter } from "@/src/fns/formatting/costFormatter.pure";
import { latencyFormatter } from "@/src/fns/formatting/latencyFormatter.pure";
import {
  AGENT_MODEL_FILTER,
  AGENT_TOOL_FILTER,
  AGENT_RUN_RECIPES,
  type AgentRecipe,
  agentQuery,
} from "../lib/agentQueries";
import { changeText, previousRange } from "../lib/periodChange";
import { type AgentStat, AgentStatStrip } from "./AgentStatStrip";

const OK = "Ok";
const ERROR = "Error";
const RUN_SERIES_COLORS = {
  [ERROR]: { color: "hsl(var(--destructive) / 0.7)" },
};
const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});

type AgentDashboardProps = {
  projectId: string;
  name: string;
  requireRun?: true;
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
    | "requireRun"
    | "range"
    | "filters"
    | "searchQuery"
    | "searchType"
    | "unsupported"
  >,
  recipe: AgentRecipe,
  id: string = recipe,
) {
  const [attempt, setAttempt] = useState(0);
  const query = useScheduledDashboardExecuteQuery(
    {
      projectId: props.projectId,
      agentScope: {
        name: props.name,
        ...(AGENT_RUN_RECIPES.has(recipe) || props.requireRun
          ? { requireRun: true }
          : {}),
      },
      query: agentQuery(props.range, recipe, props.filters),
      version: "v2",
    },
    {
      queryId: "agents:" + id,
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
const isError = (row: Record<string, unknown>) => row.level === "ERROR";

/** Recorded starts per bucket, split into the runs that errored and the rest. */
function runSeries(rows: Record<string, unknown>[]) {
  const buckets = new Map<string, { ok: number; error: number }>();
  for (const row of rows) {
    const time = String(row.time_dimension);
    const bucket = buckets.get(time) ?? { ok: 0, error: 0 };
    bucket[isError(row) ? "error" : "ok"] += Number(row.count_count ?? 0);
    buckets.set(time, bucket);
  }
  return Array.from(buckets).flatMap(([time, bucket]) => [
    { time_dimension: time, dimension: OK, metric: bucket.ok },
    { time_dimension: time, dimension: ERROR, metric: bucket.error },
  ]);
}

/** Calls per tool over the period, most called first. */
function toolSeries(rows: Record<string, unknown>[]) {
  const calls = new Map<string, number>();
  for (const row of rows) {
    const tool = String(row.name || "Unnamed");
    calls.set(tool, (calls.get(tool) ?? 0) + Number(row.count_count ?? 0));
  }
  return Array.from(calls)
    .sort((a, b) => b[1] - a[1])
    .map(([dimension, metric]) => ({
      time_dimension: undefined,
      dimension,
      metric,
    }));
}

/** Cost per bucket and model; the costliest model leads, so it takes the first colour and legend slot. */
function costSeries(rows: Record<string, unknown>[]) {
  const totals = new Map<string, number>();
  const points = rows.map((row) => {
    const dimension = String(row.providedModelName || "Unknown");
    const metric = Number(row.sum_costByType ?? 0);
    totals.set(dimension, (totals.get(dimension) ?? 0) + metric);
    return { time_dimension: String(row.time_dimension), dimension, metric };
  });
  // Series keep the order they first appear in, so each model is named once up front.
  const order = Array.from(totals)
    .sort((a, b) => b[1] - a[1])
    .map(([dimension]) => ({
      time_dimension: points[0]?.time_dimension,
      dimension,
      metric: null,
    }));
  return [...order, ...points];
}

export function AgentDashboard({
  projectId,
  name,
  requireRun,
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
    requireRun,
    range,
    filters,
    searchQuery,
    searchType,
    unsupported,
  };
  const previous = useMemo(() => previousRange(range), [range]);
  const summary = useAgentRunSummary(context);
  const previousSummary = useAgentRunSummary({
    ...context,
    range: previous,
    queryId: "agents:summary:previous:" + projectId + ":" + name,
  });
  const runs = useAgentWidget(context, "runsByLevel");
  const traces = useAgentWidget(context, "traces");
  const cost = useAgentWidget(context, "costByModel");
  const tools = useAgentWidget(context, "tools");
  const latency = useAgentWidget(context, "latency");
  const runRows = runs.data ?? [];
  // The category exists only when that cost entry was recorded, including zero.
  const costRows = (cost.data ?? []).filter((row) => row.costType === "total");
  const runCount = sum(runRows, "count_count");
  const errorCount = sum(runRows.filter(isError), "count_count");
  const recordedModelCalls = sum(costRows, "count_count");
  const spend = sum(costRows, "sum_costByType");
  const priced = cost.isSuccess && recordedModelCalls > 0;
  const change = changeText(
    summary.data?.total,
    previousSummary.data?.total,
    "percent",
  );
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
          description:
            "Named observations without a start are in Observations.",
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
  const durations = latency.data?.[0];
  const p95 = durations?.p95_latency;
  const median = durations?.p50_latency;
  const timed =
    summary.data !== undefined &&
    summary.data.total > 0 &&
    p95 !== null &&
    p95 !== undefined;
  const rated = runs.isSuccess && runCount > 0;
  const stats: AgentStat[] = [
    {
      label: "Runs",
      value: summary.data ? compactNumberFormatter(summary.data.total) : "—",
      note: change === null ? null : change + " vs previous period",
      busy: summary.isPending,
    },
    {
      label: "Error rate",
      value: rated ? percent.format(errorCount / runCount) : "—",
      note: rated
        ? compactNumberFormatter(errorCount) +
          " of " +
          compactNumberFormatter(runCount) +
          " runs"
        : null,
      busy: runs.isPending,
    },
    {
      label: "Latency p95",
      value: timed ? latencyFormatter(Number(p95)) : "—",
      note:
        timed && median !== null && median !== undefined
          ? "median " + latencyFormatter(Number(median))
          : null,
      busy: latency.isPending,
    },
    {
      label: "Cost",
      value: priced ? costFormatter(spend) : "—",
      note: priced
        ? compactNumberFormatter(recordedModelCalls) +
          " generations with recorded cost"
        : null,
      busy: cost.isPending,
    },
  ];
  return (
    <div className="ph-no-capture flex flex-col gap-3 px-4 py-3">
      <AgentStatStrip stats={stats} />
      <div className="@container">
        <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @3xl:grid-cols-3">
          <div className="h-72">
            <WidgetChartCard
              title="Runs"
              chartType="BAR_TIME_SERIES"
              data={runSeries(runRows)}
              config={RUN_SERIES_COLORS}
              line={{
                label: "Traces",
                data: (traces.data ?? []).map((row) => ({
                  time_dimension: String(row.time_dimension),
                  dimension: "Traces",
                  metric: Number(row.uniq_traceId ?? 0),
                })),
              }}
              label="Runs"
              missingValue="zero"
              content={runContent}
              actions={actions("runs", "View recorded starts")}
            />
          </div>
          <div className="h-72">
            <WidgetChartCard
              title="Cost"
              chartType="BAR_TIME_SERIES"
              data={costSeries(costRows)}
              label="Cost"
              unit="USD"
              missingValue="gap"
              content={costContent}
              actions={actions(
                "observations",
                "View matching generations",
                AGENT_MODEL_FILTER,
              )}
            />
          </div>
          <div className="h-72 @lg:col-span-2 @3xl:col-span-1">
            <WidgetChartCard
              title="Tools"
              chartType="HORIZONTAL_BAR"
              data={toolSeries(tools.data ?? [])}
              label="Calls"
              content={queryContent(tools, unsupported)}
              actions={actions(
                "observations",
                "View tool calls",
                AGENT_TOOL_FILTER,
              )}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
