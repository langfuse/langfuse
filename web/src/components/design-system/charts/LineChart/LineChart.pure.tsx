"use client";

import { type ComponentProps } from "react";

import { SeriesChartCore } from "@/src/components/design-system/charts/internal/SeriesChartCore.pure";

export type {
  LineChartLegend,
  LineChartThreshold,
} from "@/src/components/design-system/charts/internal/SeriesChartCore.pure";
export type { ChartTimeRangeSelection } from "@/src/components/design-system/charts/internal/useChartTimeRangeSelect.pure";

export function LineChart(
  props: ComponentProps<typeof SeriesChartCore> & {
    areaVariant?: never;
    areaStacked?: never;
  },
) {
  return <SeriesChartCore {...props} />;
}
