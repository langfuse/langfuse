"use client";

import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import { type ChartTimeRangeSelection } from "@/src/components/design-system/charts/LineChart/LineChart";

const ChartTimeRangeSelectionContext =
  createContext<ChartTimeRangeSelection | null>(null);

function createChartTimeRangeSelection(
  onSelectRef: RefObject<(range: { from: Date; to: Date }) => void>,
): ChartTimeRangeSelection {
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
    setSelection: (next) => {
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
      onSelectRef.current({
        from: new Date(startMs),
        to: new Date(endMs),
      });
    },
  };
}

/**
 * One drag band for every time-series chart under the dashboard grid.
 * The chart components draw and update it. This only keeps the shared window
 * and applies the committed range to the dashboard date filter.
 */
export function ChartTimeRangeSelectionProvider({
  children,
  onTimeRangeSelect,
}: {
  children: ReactNode;
  onTimeRangeSelect: (range: { from: Date; to: Date }) => void;
}) {
  const onTimeRangeSelectRef = useRef(onTimeRangeSelect);
  onTimeRangeSelectRef.current = onTimeRangeSelect;
  const [selection] = useState(() =>
    createChartTimeRangeSelection(onTimeRangeSelectRef),
  );
  return (
    <ChartTimeRangeSelectionContext.Provider value={selection}>
      {children}
    </ChartTimeRangeSelectionContext.Provider>
  );
}

export function useChartTimeRangeSelectionController() {
  return useContext(ChartTimeRangeSelectionContext) ?? undefined;
}
