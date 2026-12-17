"use client";

import type { FocusEvent, PointerEvent, ReactNode } from "react";

import { ChartTooltip } from "@/src/components/design-system/charts/internal/ChartTooltip/ChartTooltip.pure";

type ChartMark = {
  index: number;
  heading?: string;
  hint?: string;
  label: string;
  value: string;
  /** Anchor in SVG coordinates. Omit to follow the pointer. */
  point?: { x: number; y: number };
};

type MarkHandlers = {
  onPointerEnter: (event: PointerEvent<SVGElement>) => void;
  onPointerMove: (event: PointerEvent<SVGElement>) => void;
  onPointerLeave: () => void;
  onFocus: (event: FocusEvent<SVGElement | HTMLElement>) => void;
  onBlur: () => void;
};

/** A single labeled value for a custom SVG mark. */
export function ChartMarkTooltip({
  children,
}: {
  children: (controller: {
    activeIndex: number | undefined;
    hideTooltip: () => void;
    getMarkProps: (mark: ChartMark) => MarkHandlers;
  }) => ReactNode;
}) {
  return (
    <ChartTooltip placementStrategy="chart-bottom">
      {({ activeIndex, hideTooltip, getReferenceProps }) =>
        children({
          activeIndex,
          hideTooltip,
          getMarkProps: ({ index, heading, hint, point, label, value }) =>
            getReferenceProps({
              type: "items",
              index,
              heading,
              hint,
              anchor: point
                ? { type: "point", x: point.x, y: point.y }
                : { type: "pointer" },
              items: [{ id: "value", label, value }],
            }),
        })
      }
    </ChartTooltip>
  );
}
