import { type AbsoluteTimeRange, type FilterState } from "@langfuse/shared";
import { dashboardQuery } from "@langfuse/shared/query";
import { toChartFilters } from "@/src/features/chart-view/lib/chartFilterCompatibility";
import { parseChartTimestamp } from "@/src/features/widgets/chart-library/prepareTimeAxis";

export type AgentRecipe = "activity" | "runs" | "cost" | "modelCalls";
export const AGENT_TRACE_ID_FILTER: FilterState = [
  { column: "traceId", type: "string", operator: "is not empty", value: "" },
];
export const AGENT_RECORDED_START_FILTER: FilterState = [
  {
    column: "requireAgentRun",
    type: "boolean",
    operator: "=",
    value: true,
  },
  ...AGENT_TRACE_ID_FILTER,
];
export const AGENT_MODEL_FILTER: FilterState = [
  {
    column: "type",
    type: "stringOptions",
    operator: "any of",
    value: ["GENERATION"],
  },
];

function agentActivityInterval(range: AbsoluteTimeRange) {
  const duration = range.to.getTime() - range.from.getTime();
  if (duration <= 3 * 60 * 60 * 1000)
    return { granularity: "minute" as const, milliseconds: 60_000 };
  if (duration <= 14 * 24 * 60 * 60 * 1000)
    return { granularity: "hour" as const, milliseconds: 3_600_000 };
  return { granularity: "day" as const, milliseconds: 86_400_000 };
}

export function agentQuery(
  range: AbsoluteTimeRange,
  kind: AgentRecipe,
  filters: FilterState = [],
) {
  return dashboardQuery("v2", "observations", {
    dimensions: kind === "cost" ? [{ field: "costType" }] : [],
    metrics: (() => {
      if (kind === "cost")
        return [
          { measure: "costByType", aggregation: "sum" },
          { measure: "count", aggregation: "count" },
        ] as const;
      return [{ measure: "count", aggregation: "count" }] as const;
    })().map((metric) => ({ ...metric })),
    filters: toChartFilters([
      ...filters,
      ...(kind === "runs" ? AGENT_RECORDED_START_FILTER : []),
      ...(kind === "cost" || kind === "modelCalls" ? AGENT_MODEL_FILTER : []),
    ]),
    timeDimension: { granularity: agentActivityInterval(range).granularity },
    fromTimestamp: range.from.toISOString(),
    toTimestamp: range.to.toISOString(),
    orderBy: null,
  });
}

export function activityValues(
  rows: Record<string, unknown>[],
  range: AbsoluteTimeRange,
): number[] {
  const interval = agentActivityInterval(range).milliseconds;
  const counts = new Map(
    rows.map((row) => [
      parseChartTimestamp(row.time_dimension)?.getTime(),
      Number(row.count_count ?? 0),
    ]),
  );
  const values: number[] = [];
  for (
    let time = Math.floor(range.from.getTime() / interval) * interval;
    time <= range.to.getTime();
    time += interval
  )
    values.push(counts.get(time) ?? 0);
  return values;
}
