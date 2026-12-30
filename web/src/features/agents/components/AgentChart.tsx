import { type DashboardWidgetChartType } from "@langfuse/shared/src/db";
import {
  VisualizationFrame,
  type Visualization,
} from "@/src/components/design-system/charts/VisualizationFrame/VisualizationFrame";
import { type ChartProps } from "@/src/features/widgets/chart-library/chart-props";
import { isChartDataEmpty } from "@/src/features/widgets/chart-library/isChartDataEmpty";
import { usePreparedWidgetChart } from "@/src/features/widgets/components/usePreparedWidgetChart";

export type AgentChartSpec = Pick<
  ChartProps,
  "data" | "config" | "line" | "missingValue" | "metricFormatter" | "yBounds"
> & {
  chartType: DashboardWidgetChartType;
  label: string;
  unit?: Parameters<typeof usePreparedWidgetChart>[0]["unit"];
  content?: Extract<Visualization, { type: "loading" | "empty" | "error" }>;
};

/** A dashboard chart without its card, filling a sized spot inside another card. */
export function AgentChart({ content, ...chart }: AgentChartSpec) {
  const shown =
    content ??
    (isChartDataEmpty(chart.data) ? { type: "empty" as const } : undefined);
  const prepared = usePreparedWidgetChart({ ...chart, active: !shown });
  return (
    <VisualizationFrame
      content={shown ?? prepared.confirmation ?? prepared.visualization}
    />
  );
}
