import { type AbsoluteTimeRange, type FilterState } from "@langfuse/shared";
import { dashboardQuery } from "@langfuse/shared/query";
import { toChartFilters } from "@/src/features/chart-view/lib/chartFilterCompatibility";
import { parseChartTimestamp } from "@/src/features/widgets/chart-library/prepareTimeAxis";

export type AgentRecipe =
  | "activity"
  | "runs"
  | "runsByLevel"
  | "traces"
  | "cost"
  | "costByModel"
  | "latency"
  | "tools";
/** Recipes that count recorded agent starts, not every named observation. */
export const AGENT_RUN_RECIPES: ReadonlySet<AgentRecipe> = new Set([
  "runs",
  "runsByLevel",
  "traces",
  "latency",
]);
/** Recipes that return one total over the period, not a series. */
const AGENT_TOTAL_RECIPES: ReadonlySet<AgentRecipe> = new Set([
  "latency",
  "tools",
]);
const AGENT_COST_RECIPES: ReadonlySet<AgentRecipe> = new Set([
  "cost",
  "costByModel",
]);
const AGENT_DIMENSIONS: Partial<
  Record<
    AgentRecipe,
    Array<"level" | "costType" | "providedModelName" | "name">
  >
> = {
  runsByLevel: ["level"],
  cost: ["costType"],
  costByModel: ["costType", "providedModelName"],
  tools: ["name", "level"],
};
export const AGENT_TOOL_FILTER: FilterState = [
  {
    column: "type",
    type: "stringOptions",
    operator: "any of",
    value: ["TOOL"],
  },
];
export const AGENT_TRACE_ID_FILTER: FilterState = [
  { column: "traceId", type: "string", operator: "is not empty", value: "" },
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
    dimensions: (AGENT_DIMENSIONS[kind] ?? []).map((field) => ({ field })),
    metrics: (() => {
      if (AGENT_COST_RECIPES.has(kind))
        return [
          { measure: "costByType", aggregation: "sum" },
          { measure: "count", aggregation: "count" },
        ] as const;
      if (kind === "traces")
        return [{ measure: "traceId", aggregation: "uniq" }] as const;
      if (kind === "latency")
        return [
          { measure: "latency", aggregation: "p95" },
          { measure: "latency", aggregation: "p50" },
        ] as const;
      return [{ measure: "count", aggregation: "count" }] as const;
    })().map((metric) => ({ ...metric })),
    filters: toChartFilters([
      ...filters,
      ...(AGENT_RUN_RECIPES.has(kind) ? AGENT_TRACE_ID_FILTER : []),
      ...(AGENT_COST_RECIPES.has(kind) ? AGENT_MODEL_FILTER : []),
      ...(kind === "tools" ? AGENT_TOOL_FILTER : []),
    ]),
    timeDimension: AGENT_TOTAL_RECIPES.has(kind)
      ? null
      : { granularity: agentActivityInterval(range).granularity },
    fromTimestamp: range.from.toISOString(),
    toTimestamp: range.to.toISOString(),
    orderBy: null,
  });
}

/** Distinct users with a recorded agent start in the period, as one number. */
export function agentUsersQuery(range: AbsoluteTimeRange) {
  return dashboardQuery("v2", "observations", {
    dimensions: [],
    metrics: [{ measure: "uniqueUserIds", aggregation: "uniq" }],
    filters: toChartFilters(AGENT_TRACE_ID_FILTER),
    timeDimension: null,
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
