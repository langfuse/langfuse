import { useMemo } from "react";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { formatMetric } from "@/src/features/widgets/chart-library/utils";
import {
  type MetricFormatterFunction,
  type DataPoint,
} from "@/src/features/widgets/chart-library/chart-props";
import { type ViewBlock } from "@/src/features/views/definition/schema";
import { type DataTable, toNumber } from "@/src/features/views/data/table";
import { useViewRuntime } from "@/src/features/views/runtime";
import { chartUnit } from "@/src/features/views/blocks/format";

const formatPercent: MetricFormatterFunction = (value, options) => ({
  ...formatMetric(value, {
    ...options,
    maxCharacters: Math.min(options.maxCharacters ?? 5, 5),
  }),
  suffix: "%",
});

type ChartBlockConfig = Extract<ViewBlock, { kind: "chart" }>;

const TIME_SERIES = new Set([
  "LINE_TIME_SERIES",
  "AREA_TIME_SERIES",
  "BAR_TIME_SERIES",
]);

function dimensionOf(
  row: DataTable["rows"][number],
  xValue: DataTable["rows"][number][string] | undefined,
  timeSeries: boolean,
  block: Pick<ChartBlockConfig, "series" | "y">,
): string {
  if (timeSeries)
    return block.series ? String(row[block.series] ?? "") : block.y;
  return xValue !== null && xValue !== undefined ? String(xValue) : block.y;
}

function skeletonFor(chartType: ChartBlockConfig["chartType"]) {
  if (chartType === "NUMBER") return "number" as const;
  if (chartType === "PIE") return "pie" as const;
  return "chart" as const;
}

/** Maps a node's rows onto the dashboard chart library's data points. */
function toDataPoints(
  table: DataTable,
  block: Pick<ChartBlockConfig, "chartType" | "x" | "series" | "y" | "unit">,
): DataPoint[] {
  const { scale } = chartUnit(block.unit);
  const timeSeries = TIME_SERIES.has(block.chartType);
  return table.rows.map((row) => {
    const value = toNumber(row[block.y]);
    const xValue = block.x ? row[block.x] : undefined;
    return {
      time_dimension:
        timeSeries && xValue !== null && xValue !== undefined
          ? String(xValue)
          : undefined,
      dimension: dimensionOf(row, xValue, timeSeries, block),
      metric: value === null ? null : value * scale,
    };
  });
}

export function ChartBlock({
  block,
  actions,
}: {
  block: ChartBlockConfig;
  actions?: React.ComponentProps<typeof WidgetChartCard>["actions"];
}) {
  const { nodes } = useViewRuntime();
  const node = nodes.get(block.input);
  const data = useMemo(
    () => (node ? toDataPoints(node.table, block) : []),
    [node, block],
  );
  const { unit } = chartUnit(block.unit);
  const card = {
    title: block.title,
    description: block.description,
    actions,
  };
  if (!node || node.status === "loading" || node.status === "waiting")
    return (
      <WidgetChartCard
        {...card}
        chartType={block.chartType}
        data={[]}
        content={{
          type: "loading",
          progress: { type: "spinner" },
          skeleton: skeletonFor(block.chartType),
        }}
      />
    );
  if (node.status === "error")
    return (
      <WidgetChartCard
        {...card}
        content={{
          type: "error",
          message: node.error || `${node.label} failed`,
        }}
      />
    );
  const multiSeries = TIME_SERIES.has(block.chartType) && Boolean(block.series);
  return (
    <WidgetChartCard
      {...card}
      chartType={block.chartType}
      data={data}
      unit={unit}
      metricFormatter={block.unit === "percent" ? formatPercent : undefined}
      label={block.y}
      legendPosition={multiSeries ? "below" : "none"}
      missingValue="zero"
    />
  );
}
