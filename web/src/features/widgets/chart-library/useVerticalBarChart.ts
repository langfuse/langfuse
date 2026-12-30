import { type ComponentProps, useMemo } from "react";

import { type BarChart as DesignSystemBarChart } from "@/src/components/design-system/charts/BarChart/BarChart";
import { type ChartProps } from "@/src/features/widgets/chart-library/chart-props";
import { prepareCategoryBars } from "@/src/features/widgets/chart-library/prepareCategoryBars";
import {
  formatMetric,
  toFullMetricString,
} from "@/src/features/widgets/chart-library/utils";

export function useVerticalBarChart({
  data,
  config,
  metricFormatter = formatMetric,
  hideXAxisLabels = false,
  colorBarsByCategory = false,
  legendPosition,
  zeroBaseline = false,
  yScale = "linear",
  onBarSelect,
  onBarCanSelect,
}: ChartProps & { yScale?: "linear" | "symlog" }) {
  const categoryBars = useMemo(
    () => (colorBarsByCategory ? prepareCategoryBars(data) : null),
    [colorBarsByCategory, data],
  );
  const chartData = useMemo(
    () =>
      (categoryBars?.rows ?? data).map((row, index) => ({
        label: row.dimension ?? "Unknown",
        value: typeof row.metric === "number" ? row.metric : null,
        color: categoryBars?.rows[index]?.fill,
      })),
    [categoryBars, data],
  );
  const formatValue = (value: number) =>
    toFullMetricString(metricFormatter(value, { style: "compact" }));

  const chart = {
    data: chartData,
    color: config?.metric?.color ?? "hsl(var(--chart-fill-1))",
    valueFormatter: formatValue,
    hideXAxisLabels,
    zeroBaseline,
    yScale,
    legend:
      colorBarsByCategory && legendPosition !== "none"
        ? {
            items: (categoryBars?.legend ?? []).map((item) => ({
              id: item.category,
              label: item.category,
              color: item.color,
            })),
          }
        : undefined,
    ...(onBarSelect
      ? {
          onSelect: (index: number) => {
            const row = (categoryBars?.rows ?? data)[index];
            if (!row) return;
            onBarSelect({ dimension: row.dimension });
          },
          ...(onBarCanSelect
            ? {
                canSelect: (index: number) => {
                  const row = (categoryBars?.rows ?? data)[index];
                  return Boolean(
                    row && onBarCanSelect({ dimension: row.dimension }),
                  );
                },
              }
            : {}),
        }
      : {}),
  } satisfies ComponentProps<typeof DesignSystemBarChart>;
  return { visualization: { type: "bar" as const, ...chart } };
}
