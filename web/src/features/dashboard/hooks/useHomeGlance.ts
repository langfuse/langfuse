import {
  type AbsoluteTimeRange,
  getGenerationLikeTypes,
} from "@langfuse/shared";
import { dashboardQuery } from "@langfuse/shared/query";

import {
  AGENT_TRACE_ID_FILTER,
  agentActivityInterval,
} from "@/src/features/agents/lib/agentQueries";
import {
  changeText,
  previousRange,
} from "@/src/features/agents/lib/periodChange";
import { toChartFilters } from "@/src/features/chart-view/lib/chartFilterCompatibility";
import { useScheduledDashboardExecuteQuery } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { requestedHistoryDays } from "@/src/features/plan-locks/fns/requestedHistoryDays";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";

/** Stands in for a period without bounds, which is never queried. */
const NO_PERIOD: AbsoluteTimeRange = { from: new Date(0), to: new Date(0) };

export type HomeGlanceMetric = {
  label: string;
  /** "—" until the total is known, and when its query failed. */
  value: string;
  busy: boolean;
  /** Change against the period of the same length before, e.g. "+12%". */
  change: string | null;
  /** Whether a rise is good news for this metric. */
  riseIsGood: boolean;
  chart: {
    /** One bar per interval of the period; null until read. */
    data:
      | { time_dimension: string; dimension: string; metric: number }[]
      | null;
    unit?: "USD";
  };
};

type Rows = Record<string, unknown>[] | undefined;

const sum = (rows: Rows, field: string) =>
  rows?.reduce((total, row) => total + Number(row[field] ?? 0), 0);
const first = (rows: Rows, field: string) =>
  rows ? Number(rows[0]?.[field] ?? 0) : undefined;

const bars = (rows: Rows, field: string, label: string) =>
  rows
    ? rows.map((row) => ({
        time_dimension: String(row.time_dimension),
        dimension: label,
        metric: Number(row[field] ?? 0),
      }))
    : null;

const DAY_MS = 86_400_000;

/**
 * Bar size per period. A week gets 2-hour bars, so they are wide enough to
 * read. A month gets 4-hour bars, so its bars stay thin.
 */
function glanceGranularity(range: AbsoluteTimeRange) {
  const days = (range.to.getTime() - range.from.getTime()) / DAY_MS;
  if (days > 14 && days <= 31) return "4h" as const;
  if (days > 3 && days <= 7) return "2h" as const;
  return agentActivityInterval(range).granularity;
}

type ObservationsKind = "activity" | "cost" | "tools";

function observationsMetrics(kind: ObservationsKind) {
  if (kind === "cost") {
    return [{ measure: "totalCost", aggregation: "sum" } as const];
  }
  if (kind === "tools") {
    return [{ measure: "toolCalls", aggregation: "sum" } as const];
  }
  return [
    { measure: "traceId", aggregation: "uniq" } as const,
    { measure: "uniqueUserIds", aggregation: "uniq" } as const,
  ];
}

function observationsFilters(kind: ObservationsKind) {
  if (kind === "cost") {
    return [
      {
        column: "type",
        operator: "any of",
        value: getGenerationLikeTypes(),
        type: "stringOptions",
      } as const,
    ];
  }
  return kind === "tools" ? [] : toChartFilters(AGENT_TRACE_ID_FILTER);
}

function observationsQuery(
  range: AbsoluteTimeRange,
  kind: ObservationsKind,
  series: boolean,
) {
  return dashboardQuery("v2", "observations", {
    dimensions: [],
    metrics: observationsMetrics(kind),
    filters: observationsFilters(kind),
    timeDimension: series ? { granularity: glanceGranularity(range) } : null,
    fromTimestamp: range.from.toISOString(),
    toTimestamp: range.to.toISOString(),
    orderBy: null,
  });
}

function useGlanceQuery(
  projectId: string,
  queryId: string,
  query: Parameters<typeof useScheduledDashboardExecuteQuery>[0]["query"],
  enabled: boolean,
) {
  return useScheduledDashboardExecuteQuery(
    { projectId, version: "v2", query },
    {
      queryId: "home:glance:" + queryId,
      retry: 1,
      enabled: !!projectId && enabled,
      meta: { silentAllErrors: true },
    },
  );
}

const count = (value: number | undefined) =>
  value === undefined ? "—" : formatNumber(value, { notation: "compact" });

/**
 * Home's four numbers over the period, each with its bars and its change; null
 * is a period without bounds. A period whose previous one starts before the
 * plan's data history (`historyDays`) has no change.
 */
export function useHomeGlance(
  projectId: string,
  period: AbsoluteTimeRange | null,
  historyDays: number | null,
): HomeGlanceMetric[] {
  const enabled = period !== null;
  const range = period ?? NO_PERIOD;
  const before = previousRange(range);
  const comparable =
    enabled &&
    (historyDays === null ||
      requestedHistoryDays(before.from, new Date()) <= historyDays);

  const activity = useGlanceQuery(
    projectId,
    "activity:series",
    observationsQuery(range, "activity", true),
    enabled,
  );
  // Distinct traces and users do not add up across bars, so each period's
  // total is its own query.
  const activityNow = useGlanceQuery(
    projectId,
    "activity:now",
    observationsQuery(range, "activity", false),
    enabled,
  );
  const activityBefore = useGlanceQuery(
    projectId,
    "activity:before",
    observationsQuery(before, "activity", false),
    comparable,
  );
  const cost = useGlanceQuery(
    projectId,
    "cost:series",
    observationsQuery(range, "cost", true),
    enabled,
  );
  const costBefore = useGlanceQuery(
    projectId,
    "cost:before",
    observationsQuery(before, "cost", false),
    comparable,
  );
  const tools = useGlanceQuery(
    projectId,
    "tools:series",
    observationsQuery(range, "tools", true),
    enabled,
  );
  const toolsBefore = useGlanceQuery(
    projectId,
    "tools:before",
    observationsQuery(before, "tools", false),
    comparable,
  );

  const traces = first(activityNow.data, "uniq_traceId");
  const users = first(activityNow.data, "uniq_uniqueUserIds");
  const costTotal = sum(cost.data, "sum_totalCost");
  const toolsTotal = sum(tools.data, "sum_toolCalls");

  return [
    {
      label: "Traces",
      value: count(traces),
      busy: activityNow.isPending,
      change: changeText(
        traces,
        first(activityBefore.data, "uniq_traceId"),
        "percent",
      ),
      riseIsGood: true,
      chart: { data: bars(activity.data, "uniq_traceId", "Traces") },
    },
    {
      label: "Model cost",
      value:
        costTotal === undefined
          ? "—"
          : formatUsd(costTotal, { style: "adaptive" }),
      busy: cost.isPending,
      change: changeText(
        costTotal,
        first(costBefore.data, "sum_totalCost"),
        "percent",
      ),
      riseIsGood: false,
      chart: {
        data: bars(cost.data, "sum_totalCost", "Model cost"),
        unit: "USD",
      },
    },
    {
      label: "Tools called",
      value: count(toolsTotal),
      busy: tools.isPending,
      change: changeText(
        toolsTotal,
        first(toolsBefore.data, "sum_toolCalls"),
        "percent",
      ),
      riseIsGood: true,
      chart: { data: bars(tools.data, "sum_toolCalls", "Tools called") },
    },
    {
      label: "Users",
      value: count(users),
      busy: activityNow.isPending,
      change: changeText(
        users,
        first(activityBefore.data, "uniq_uniqueUserIds"),
        "percent",
      ),
      riseIsGood: true,
      chart: { data: bars(activity.data, "uniq_uniqueUserIds", "Users") },
    },
  ];
}
