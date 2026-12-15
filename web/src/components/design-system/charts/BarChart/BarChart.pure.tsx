"use client";

import {
  BarChartCore,
  type SingleBarChartCoreProps,
} from "@/src/components/design-system/charts/internal/BarChartCore.pure";

type BarChartProps = Omit<SingleBarChartCoreProps, "barSpacing" | "layout">;

export function BarChart(props: BarChartProps) {
  return <BarChartCore {...props} layout="single" barSpacing="default" />;
}
