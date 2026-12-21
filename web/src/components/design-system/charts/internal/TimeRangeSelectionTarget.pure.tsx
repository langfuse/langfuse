"use client";

import type { PointerEvent as ReactPointerEvent } from "react";

import { timeRangeSelectionPointerStyle } from "@/src/components/design-system/charts/TimeRangeSelection/TimeRangeSelection.pure";

export function TimeRangeSelectionTarget({
  plot,
  onPointerDown,
}: {
  plot: { left: number; top: number; width: number; height: number };
  onPointerDown: (event: ReactPointerEvent<SVGRectElement>) => void;
}) {
  return (
    <rect
      x={plot.left}
      y={plot.top}
      width={plot.width}
      height={plot.height}
      fill="transparent"
      aria-hidden="true"
      className="cursor-crosshair"
      style={timeRangeSelectionPointerStyle}
      onPointerDown={onPointerDown}
    />
  );
}
