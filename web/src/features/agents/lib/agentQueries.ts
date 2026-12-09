import { type AbsoluteTimeRange, type FilterState } from "@langfuse/shared";
import { dashboardQuery } from "@langfuse/shared/query";
import { toChartFilters } from "@/src/features/chart-view/lib/chartFilterCompatibility";
import { parseChartTimestamp } from "@/src/features/widgets/chart-library/prepareTimeAxis";

export type AgentRecipe = "activity" | "runs" | "cost" | "models";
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
    dimensions: kind === "models" ? [{ field: "providedModelName" }] : [],
    metrics: (() => {
      if (kind === "runs")
        return [
          { measure: "count", aggregation: "count" },
          { measure: "latency", aggregation: "p50" },
        ] as const;
      if (kind === "cost" || kind === "models")
        return [
          { measure: "totalCost", aggregation: "sum" },
          { measure: "pricedObservationCount", aggregation: "sum" },
          { measure: "count", aggregation: "count" },
        ] as const;
      return [{ measure: "count", aggregation: "count" }] as const;
    })().map((metric) => ({ ...metric })),
    filters: toChartFilters([
      ...filters,
      ...(kind === "cost" || kind === "models" ? AGENT_MODEL_FILTER : []),
    ]),
    timeDimension:
      kind === "models"
        ? null
        : { granularity: agentActivityInterval(range).granularity },
    fromTimestamp: range.from.toISOString(),
    toTimestamp: range.to.toISOString(),
    orderBy:
      kind === "models"
        ? [{ field: "sum_totalCost", direction: "desc" }]
        : null,
    ...(kind === "models"
      ? { chartConfig: { type: "table" as const, row_limit: 20 } }
      : {}),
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
