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
import {
  changeText,
  changeTone,
  pointsChange,
  previousRange,
} from "../lib/periodChange";
import { type AgentStatTab } from "../components/AgentStatTabs";
import { useAgentRunSummary } from "./useAgentRunSummary";

const RUNS = "Runs";
export const RUN_SERIES_COLORS = {
  [RUNS]: { color: "hsl(var(--chart-fill-1) / 0.5)" },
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
  deferWidgets?: boolean;
};

function agentWidgetScope(name: string, recipe: AgentRecipe): AgentScope {
  if (recipe === "runs") return { name, selection: "runs" };
  return AGENT_RUN_RECIPES.has(recipe) ? { name, requireRun: true } : { name };
}

export function useAgentWidget(
  props: AgentDashboardContext,
  recipe: AgentRecipe,
  enabled = true,
  queryId = "agents:" + recipe,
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
      queryId,
      enabled: enabled && !props.unsupported && !props.deferWidgets,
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
// The category exists only when that cost entry was recorded, including zero.
const isTotalCost = (row: Record<string, unknown>) => row.costType === "total";

/** A period's headline numbers; null where the period cannot tell. */
type PeriodTotals = {
  runs: number | null;
  p95: number | null;
  spend: number | null;
  errorRate: number | null;
};

/** The headline numbers of the period before, from its widget rows. */
function totalsBefore(
  runs: number | undefined,
  runRows: Record<string, unknown>[],
  costRows: Record<string, unknown>[],
  latencyRows: Record<string, unknown>[],
): PeriodTotals {
  const runCount = sum(runRows, "count_count");
  const p95 = latencyRows[0]?.p95_latency;
  return {
    runs: runs ?? null,
    p95: p95 === null || p95 === undefined ? null : Number(p95),
    spend: sum(costRows.filter(isTotalCost), "sum_costByType"),
    errorRate:
      runCount > 0
        ? sum(runRows.filter(isError), "count_count") / runCount
        : null,
  };
}

/**
 * Each stat tab's change against the period before: a percent, and points for
 * the error rate. Null when it cannot be told.
 */
function periodChanges(now: PeriodTotals, before: PeriodTotals) {
  const toned = (text: string | null, better: "more" | "less") =>
    text === null ? null : { text, tone: changeTone(text, better) };
  const relative = (key: keyof PeriodTotals, better: "more" | "less") =>
    toned(changeText(now[key], before[key], "percent"), better);
  return {
    runs: relative("runs", "more"),
    latency: relative("p95", "less"),
    cost: relative("spend", "less"),
    errorRate: toned(pointsChange(now.errorRate, before.errorRate), "less"),
  };
}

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
export function useAgentDashboard(
  context: AgentDashboardContext,
  summary: ReturnType<typeof useAgentRunSummary>,
) {
  const { projectId, name, range, unsupported } = context;
  const previous = useMemo(() => previousRange(range), [range]);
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
  const before = useMemo(
    () => ({ ...context, range: previous }),
    [context, previous],
  );
  const runsBefore = useAgentWidget(
    before,
    "runsByLevel",
    true,
    "agents:runsByLevel:previous",
  );
  const costBefore = useAgentWidget(
    before,
    "costByModel",
    true,
    "agents:costByModel:previous",
  );
  const latencyBefore = useAgentWidget(
    before,
    "latency",
    true,
    "agents:latency:previous",
  );
  const runRows = runs.data ?? [];
  const costRows = (cost.data ?? []).filter(isTotalCost);
  const runCount = sum(runRows, "count_count");
  const errorCount = sum(runRows.filter(isError), "count_count");
  const recordedModelCalls = sum(costRows, "count_count");
  const spend = sum(costRows, "sum_costByType");
  const priced = cost.isSuccess && recordedModelCalls > 0;
  const p95 = latency.data?.[0]?.p95_latency;
  const rated = runs.isSuccess && runCount > 0;
  const timed =
    latency.isSuccess && p95 != null && Number.isFinite(Number(p95));
  const changes = periodChanges(
    {
      runs: summary.data?.total ?? null,
      p95: timed ? Number(p95) : null,
      spend: priced ? spend : null,
      errorRate: rated ? errorCount / runCount : null,
    },
    totalsBefore(
      previousSummary.data?.total,
      runsBefore.data ?? [],
      costBefore.data ?? [],
      latencyBefore.data ?? [],
    ),
  );
  const stats: AgentStatTab[] = [
    {
      label: "Runs",
      value: summary.data
        ? formatNumber(summary.data.total, { notation: "compact" })
        : "—",
      muted: !summary.data?.total,
      busy: summary.isPending,
      change: changes.runs,
    },
    {
      label: "Latency p95",
      value: timed ? formatLatency(Number(p95)) : "—",
      muted: !timed || Number(p95) === 0,
      busy: latency.isPending,
      change: changes.latency,
    },
    {
      label: "Cost",
      value: priced ? formatUsd(spend, { style: "adaptive" }) : "—",
      muted: !priced || spend === 0,
      busy: cost.isPending,
      change: changes.cost,
    },
    {
      label: "Error rate",
      value: rated ? percent.format(errorCount / runCount) : "—",
      muted: !rated || errorCount === 0,
      busy: runs.isPending,
      change: changes.errorRate,
    },
  ];
  const totalRuns = sum(combined.data ?? [], "count_count");
  const showTraceActivity =
    summary.data?.total === 0 &&
    combined.isSuccess &&
    totalRuns === 0 &&
    traces.isSuccess &&
    Boolean(traces.data?.some((row) => Number(row.uniq_traceId) > 0));
  const buckets = runBuckets(runRows);
  const costs = costSeries(costRows);
  const toolData = toolSeries(tools.data ?? []);
  const runContent =
    agentQueryContent(combined, unsupported) ??
    (totalRuns === 0
      ? { type: "empty" as const, message: "No runs in this period" }
      : undefined);
  return {
    stats,
    showTraceActivity,
    runs: {
      totals: (combined.data ?? []).map((row) => ({
        time_dimension: String(row.time_dimension),
        dimension: RUNS,
        metric: Number(row.count_count ?? 0),
      })),
      recorded: runs.isSuccess ? runCount : undefined,
      config: RUN_SERIES_COLORS,
      line: traces.isSuccess
        ? {
            label: "Named traces",
            color: TRACES_LINE_COLOR,
            data: (traces.data ?? []).map((row) => ({
              time_dimension: String(row.time_dimension),
              dimension: "Named traces",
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
