"use client";

import { useRef, useState, type RefObject } from "react";
import { type ChartProps } from "@/src/features/widgets/chart-library/chart-props";

type TimeRangeSync = NonNullable<
  NonNullable<ChartProps["sync"]>["timeRangeSync"]
>;

type SharedTimeRange = TimeRangeSync & {
  commit: (range: { from: Date; to: Date }) => void;
};

function createSharedTimeRange(
  onSelectRef: RefObject<
    ((range: { from: Date; to: Date }) => void) | undefined
  >,
): SharedTimeRange {
  let selection: { from: Date; to: Date } | null = null;
  const listeners = new Set<() => void>();
  const emit = () => {
    listeners.forEach((listener) => listener());
  };
  return {
    getSelection: () => selection,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onSelectionChange: (next) => {
      if (
        selection?.from.getTime() === next?.from.getTime() &&
        selection?.to.getTime() === next?.to.getTime()
      ) {
        return;
      }
      selection = next;
      emit();
    },
    commit: (range) => {
      const startMs = Math.min(range.from.getTime(), range.to.getTime());
      const endMs = Math.max(range.from.getTime(), range.to.getTime());
      if (endMs <= startMs) return;
      onSelectRef.current?.({
        from: new Date(startMs),
        to: new Date(endMs),
      });
    },
  };
}

/**
 * One drag window for the charts that receive it as `sync.timeRangeSync`.
 * The object is stable, so pointer moves update subscribers without rendering
 * the dashboard again.
 */
export function useSharedChartTimeRange(
  onTimeRangeSelect: ((range: { from: Date; to: Date }) => void) | undefined,
): SharedTimeRange | undefined {
  const onTimeRangeSelectRef = useRef(onTimeRangeSelect);
  onTimeRangeSelectRef.current = onTimeRangeSelect;
  const [timeRange] = useState(() =>
    createSharedTimeRange(onTimeRangeSelectRef),
  );
  return onTimeRangeSelect ? timeRange : undefined;
}
