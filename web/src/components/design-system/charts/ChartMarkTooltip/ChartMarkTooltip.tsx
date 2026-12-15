"use client";

import { type ComponentProps } from "react";

import { ChartTooltip } from "@/src/components/design-system/charts/internal/ChartTooltip/ChartTooltip.pure";

/** The chart tooltip, for marks a feature draws itself outside the chart components. */
export function ChartMarkTooltip(props: ComponentProps<typeof ChartTooltip>) {
  return <ChartTooltip {...props} />;
}
