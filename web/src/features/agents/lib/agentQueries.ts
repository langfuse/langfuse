import { type AbsoluteTimeRange, type FilterState } from "@langfuse/shared";
import { dashboardQuery } from "@langfuse/shared/query";
import { toChartFilters } from "@/src/features/chart-view/lib/chartFilterCompatibility";
import { parseChartTimestamp } from "@/src/features/widgets/chart-library/prepareTimeAxis";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";

export type AgentRecipe =
  | "activity"
  | "runs"
  | "runsByLevel"
  | "traces"
  | "cost"
  | "costByModel"
  | "latency"
  | "latencySeries"
  | "tools";
/** Recipes that count recorded agent starts, not every named observation. */
export const AGENT_RUN_RECIPES: ReadonlySet<AgentRecipe> = new Set([
  "runs",
  "runsByLevel",
  "latency",
  "latencySeries",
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
const AGENT_TOOL_FILTER: FilterState = [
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
const AGENT_MODEL_FILTER: FilterState = [
  {
    column: "type",
    type: "stringOptions",
    operator: "any of",
    value: ["GENERATION"],
  },
];

const PICK_COLUMNS = { model: "providedModelName", tool: "name" } as const;

function singleOption(filters: FilterState, column: string) {
  const filter = filters.find((entry) => entry.column === column);
  return filter?.type === "stringOptions" &&
    filter.operator === "any of" &&
    filter.value.length === 1
    ? (filter.value[0] ?? null)
    : null;
}

/** Only a matching type and dimension form a card selection. */
export function agentDrilldownPick(filters: FilterState) {
  const type = singleOption(filters, "type");
  return {
    model:
      type === "GENERATION" ? singleOption(filters, PICK_COLUMNS.model) : null,
    tool: type === "TOOL" ? singleOption(filters, PICK_COLUMNS.tool) : null,
  };
}

export function agentDrilldownFilters(
  filters: FilterState,
  kind: keyof typeof PICK_COLUMNS,
  value: string,
): FilterState {
  const picked = agentDrilldownPick(filters);
  const column = PICK_COLUMNS[kind];
  const other = kind === "model" ? "tool" : "model";
  const rest = filters.filter(
    (f) =>
      f.column !== "type" &&
      f.column !== column &&
      (picked[other] === null || f.column !== PICK_COLUMNS[other]),
  );
  if (picked[kind] === value) return rest;
  return [
    ...rest,
    ...(kind === "model" ? AGENT_MODEL_FILTER : AGENT_TOOL_FILTER),
    { column, type: "stringOptions", operator: "any of", value: [value] },
  ];
}

/** Only a card-originated filter narrows the rows without hiding its source chart. */
export function agentDashboardFilters(
  filters: FilterState,
  pick: string | null | undefined,
) {
  if (pick !== "model" && pick !== "tool") return filters;
  const value = agentDrilldownPick(filters)[pick];
  return value === null ? filters : agentDrilldownFilters(filters, pick, value);
}

export function agentActivityInterval(range: AbsoluteTimeRange) {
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
        return [{ measure: "latency", aggregation: "p95" }] as const;
      if (kind === "latencySeries")
        return [
          { measure: "latency", aggregation: "p50" },
          { measure: "latency", aggregation: "p75" },
          { measure: "latency", aggregation: "p90" },
          { measure: "latency", aggregation: "p95" },
          { measure: "latency", aggregation: "p99" },
        ] as const;
      return [{ measure: "count", aggregation: "count" }] as const;
    })().map((metric) => ({ ...metric })),
    filters: toChartFilters([
      ...filters,
      ...(kind === "traces" || AGENT_RUN_RECIPES.has(kind)
        ? AGENT_TRACE_ID_FILTER
        : []),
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

/** The start of every interval `activityValues` counts, in the same order. */
export function activityTimes(range: AbsoluteTimeRange): number[] {
  const interval = agentActivityInterval(range).milliseconds;
  const times: number[] = [];
  for (
    let time = Math.floor(range.from.getTime() / interval) * interval;
    time <= range.to.getTime();
    time += interval
  )
    times.push(time);
  return times;
}

export function activityValues(
  rows: Record<string, unknown>[],
  range: AbsoluteTimeRange,
): number[] {
  const counts = new Map(
    rows.map((row) => [
      parseChartTimestamp(row.time_dimension)?.getTime(),
      Number(row.count_count ?? 0),
    ]),
  );
  return activityTimes(range).map((time) => counts.get(time) ?? 0);
}

/** A card's cost text: nothing until the rows arrive, "No cost" when none are priced. */
export function agentCostText(
  rows: Record<string, unknown>[] | undefined,
): string | null {
  if (!rows) return null;
  const priced = rows.filter((row) => row.costType === "total");
  if (priced.length === 0) return "No cost";
  return formatUsd(
    priced.reduce((total, row) => total + Number(row.sum_costByType ?? 0), 0),
    { style: "adaptive" },
  );
}
