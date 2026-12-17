import { useMemo, useState } from "react";
import {
  type AbsoluteTimeRange,
  type AgentScope,
  type FilterState,
  type TracingSearchType,
} from "@langfuse/shared";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { formatLatency } from "@/src/fns/formatting/formatLatency.pure";
import {
  AGENT_RUN_RECIPES,
  type AgentRecipe,
  agentQuery,
} from "../lib/agentQueries";
import { changeText, previousRange } from "../lib/periodChange";
import { type AgentStatTab } from "../components/AgentStatTabs";
import { useAgentRunSummary } from "./useAgentRunSummary";

const RUNS = "Recorded";
const INFERRED = "Inferred";
export const RUN_SERIES_COLORS = {
  [RUNS]: { color: "hsl(var(--chart-fill-1) / 0.5)" },
  [INFERRED]: { color: "hsl(var(--chart-fill-2) / 0.5)" },
};
export const TRACES_LINE_COLOR = "hsl(var(--chart-1))";
const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});

export type AgentDashboardContext = {
  projectId: string;
  name: string;
  range: AbsoluteTimeRange;
  filters: FilterState;
  searchQuery: string | null;
  searchType: TracingSearchType[];
  unsupported: boolean;
};

function agentWidgetScope(name: string, recipe: AgentRecipe): AgentScope {
  if (recipe === "runs") return { name, selection: "runs" };
  if (recipe === "traces") return { name };
  if (recipe === "tools" || recipe === "cost" || recipe === "costByModel")
    return { name, selection: "attributed" };
  return AGENT_RUN_RECIPES.has(recipe)
    ? { name, selection: "recorded" }
    : { name };
}

export function useAgentWidget(
  props: AgentDashboardContext,
  recipe: AgentRecipe,
  enabled = true,
) {
  const [attempt, setAttempt] = useState(0);
  const query = useScheduledDashboardExecuteQuery(
    {
      projectId: props.projectId,
      agentScope: agentWidgetScope(props.name, recipe),
      query: agentQuery(props.range, recipe, props.filters),
      version: "v2",
    },
    {
      queryId: "agents:" + recipe,
      enabled: enabled && !props.unsupported,
      refreshKey: attempt,
      retry: 1,
      useSSE: true,
    },
  );
  return {
    ...query,
    data: props.unsupported ? undefined : query.data,
    retry: () => setAttempt(attempt + 1),
  };
}

export function agentQueryContent(
  query: Pick<
    ReturnType<typeof useAgentWidget>,
    "isError" | "isPending" | "retry"
  >,
  unsupported: boolean,
) {
  if (unsupported)
    return {
      type: "empty" as const,
      message: "No chart for this search or filter",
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
function runBuckets(rows: Record<string, unknown>[]) {
  const buckets = new Map<string, { ok: number; error: number }>();
  for (const row of rows) {
    const time = String(row.time_dimension);
    const bucket = buckets.get(time) ?? { ok: 0, error: 0 };
    bucket[isError(row) ? "error" : "ok"] += Number(row.count_count ?? 0);
    buckets.set(time, bucket);
  }
  return Array.from(buckets);
}

/** A bucket's total includes both starts and named traces without a start. */
function runSeries(
  buckets: ReturnType<typeof runBuckets>,
  combined: Record<string, unknown>[],
) {
  const starts = new Map(buckets);
  return combined.flatMap((row) => {
    const time_dimension = String(row.time_dimension);
    const bucket = starts.get(time_dimension);
    const recorded = bucket ? bucket.ok + bucket.error : 0;
    const inferred = Number(row.count_count ?? 0) - recorded;
    return [
      { time_dimension, dimension: RUNS, metric: recorded },
      { time_dimension, dimension: INFERRED, metric: Math.max(0, inferred) },
    ];
  });
}

/** Calls per tool over the period, most called first. */
function toolSeries(rows: Record<string, unknown>[]) {
  const calls = new Map<string, number>();
  for (const row of rows) {
    const tool = String(row.name ?? "");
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
    const dimension = String(row.providedModelName ?? "");
    const metric = Number(row.sum_costByType ?? 0);
    totals.set(dimension, (totals.get(dimension) ?? 0) + metric);
    return { time_dimension: String(row.time_dimension), dimension, metric };
  });
  const models = Array.from(totals)
    .sort((a, b) => b[1] - a[1])
    .map(([name, cost]) => ({ name, cost }));
  // Series keep the order they first appear in, so each model is named once up front.
  const order = models.map((model) => ({
    time_dimension: points[0]?.time_dimension,
    dimension: model.name,
    metric: null,
  }));
  return { data: [...order, ...points], models };
}

/** One agent's numbers and chart series over a period. */
export function useAgentDashboard(context: AgentDashboardContext) {
  const { projectId, name, range, unsupported } = context;
  const previous = useMemo(() => previousRange(range), [range]);
  const summary = useAgentRunSummary(context);
  const previousSummary = useAgentRunSummary({
    ...context,
    range: previous,
    queryId: "agents:summary:previous:" + projectId + ":" + name,
  });
  const runs = useAgentWidget(context, "runsByLevel");
  const combined = useAgentWidget(context, "runs");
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
  const p95 = latency.data?.[0]?.p95_latency;
  const rated = runs.isSuccess && runCount > 0;
  const timed = rated && latency.isSuccess && p95 !== null && p95 !== undefined;
  const stats: AgentStatTab[] = [
    {
      label: "Runs",
      value: summary.data
        ? formatNumber(summary.data.total, { notation: "compact" })
        : "—",
      muted: !summary.data?.total,
      busy: summary.isPending,
    },
    {
      label: "Latency p95",
      value: timed ? formatLatency(Number(p95)) : "—",
      muted: !timed || Number(p95) === 0,
      busy: latency.isPending || runs.isPending,
    },
    {
      label: "Cost",
      value: priced ? formatUsd(spend, { style: "adaptive" }) : "—",
      muted: !priced || spend === 0,
      busy: cost.isPending,
    },
    {
      label: "Error rate",
      value: rated ? percent.format(errorCount / runCount) : "—",
      muted: !rated || errorCount === 0,
      busy: runs.isPending,
    },
  ];
  const buckets = runBuckets(runRows);
  const totalRuns = sum(combined.data ?? [], "count_count");
  const costs = costSeries(costRows);
  const toolData = toolSeries(tools.data ?? []);
  const runContent =
    agentQueryContent(combined, unsupported) ??
    agentQueryContent(runs, unsupported) ??
    (totalRuns === 0
      ? { type: "empty" as const, message: "No runs in this period" }
      : undefined);
  return {
    stats,
    /** The Runs change against the period before, as text; null when it cannot be told. */
    runsChange: change,
    runs: {
      totals: runSeries(buckets, combined.data ?? []),
      inferred:
        runs.isSuccess && combined.isSuccess
          ? Math.max(0, totalRuns - runCount)
          : undefined,
      recorded: runs.isSuccess ? runCount : undefined,
      config: RUN_SERIES_COLORS,
      line: traces.isSuccess
        ? {
            label: "Traces",
            color: TRACES_LINE_COLOR,
            data: (traces.data ?? []).map((row) => ({
              time_dimension: String(row.time_dimension),
              dimension: "Traces",
              metric: Number(row.uniq_traceId ?? 0),
            })),
          }
        : undefined,
      content: runContent,
    },
    errorRate: {
      // A bucket without runs has no rate, so the line breaks there.
      data: buckets.map(([time, bucket]) => ({
        time_dimension: time,
        dimension: "Error rate",
        metric:
          bucket.ok + bucket.error > 0
            ? bucket.error / (bucket.ok + bucket.error)
            : null,
      })),
      content:
        agentQueryContent(runs, unsupported) ??
        (runCount === 0
          ? {
              type: "empty" as const,
              message: "Error rate requires recorded runs",
            }
          : undefined),
    },
    cost: {
      data: costs.data,
      models: costs.models,
      recordedModelCalls,
      total: priced ? spend : null,
      busy: cost.isPending,
      content:
        agentQueryContent(cost, unsupported) ??
        (recordedModelCalls === 0
          ? {
              type: "empty" as const,
              message: "No data",
            }
          : undefined),
    },
    tools: {
      data: toolData,
      total: toolData.reduce((total, tool) => total + tool.metric, 0),
      busy: tools.isPending,
      content:
        agentQueryContent(tools, unsupported) ??
        (toolData.length === 0
          ? { type: "empty" as const, message: "No tools recorded" }
          : undefined),
    },
  };
}
