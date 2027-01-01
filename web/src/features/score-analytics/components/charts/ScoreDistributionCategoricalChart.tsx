/* eslint-disable @repo/no-length-as-boolean */
import { useMemo } from "react";
import { BarChart } from "@/src/components/design-system/charts/BarChart/BarChart";
import { StackedBarChart } from "@/src/components/design-system/charts/StackedBarChart/StackedBarChart";
import { buildCategoricalDistributionChartData } from "../../lib/categorical-distribution";

interface CategoricalChartProps {
  distribution1: Array<{ binIndex: number; count: number }>;
  categories: string[];
  score1Name: string;
  stackedDistribution?: Array<{
    score1Category: string;
    score2Stack: string;
    count: number;
  }>;
  score2Categories?: string[];
  score2Name?: string;
  score2Source?: string;
  colors: Record<string, string>;
}

export function ScoreDistributionCategoricalChart({
  distribution1,
  categories,
  score1Name,
  stackedDistribution,
  score2Categories,
  score2Name,
  score2Source,
  colors,
}: CategoricalChartProps) {
  const { data, series } = useMemo(
    () =>
      buildCategoricalDistributionChartData({
        stackedDistribution,
        score2Categories,
        score2Name,
        score2Source,
        colors,
      }),
    [stackedDistribution, score2Categories, score2Name, score2Source, colors],
  );

  if (stackedDistribution?.length && score2Categories) {
    return (
      <StackedBarChart
        data={data}
        series={series}
        categoryXAxisLabels
        legend={{
          visibility: "visible",
          interaction: "toggle",
          summary: "none",
        }}
      />
    );
  }
  const firstColor = categories[0]
    ? colors[categories[0]]
    : Object.values(colors)[0];
  return (
    <BarChart
      data={[...distribution1]
        .sort((a, b) => a.binIndex - b.binIndex)
        .map((item) => ({
          label: categories[item.binIndex] ?? `Category ${item.binIndex}`,
          value: item.count,
        }))}
      color={firstColor}
      tooltipValueLabel={score1Name}
      tooltipHeading={(label) => label}
      legend={{
        items: [
          {
            id: "score1",
            label: score1Name,
            color: firstColor ?? "hsl(var(--chart-1))",
          },
        ],
      }}
    />
  );
}
