"use client";

import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

type ChartTimeRangeController = {
  getSelection: () => { from: Date; to: Date } | null;
  subscribe: (listener: () => void) => () => void;
  onSelectionChange: (selection: { from: Date; to: Date } | null) => void;
  commit: (range: { from: Date; to: Date }) => void;
};

const ChartTimeRangeSelectionContext =
  createContext<ChartTimeRangeController | null>(null);

function createChartTimeRangeSelection(
  onSelectRef: RefObject<(range: { from: Date; to: Date }) => void>,
): ChartTimeRangeController {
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
      onSelectRef.current({
        from: new Date(startMs),
        to: new Date(endMs),
      });
    },
  };
}

/**
 * One drag band for every time-series chart under the dashboard grid.
 * Charts draw and update it. This keeps the shared window and applies the
 * committed range to the dashboard date filter.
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
