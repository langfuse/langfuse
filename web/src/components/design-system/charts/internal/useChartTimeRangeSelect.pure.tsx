"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from "react";

import {
  gestureIntent,
  selectionFromDrag,
  type TimeExtent,
} from "@/src/components/design-system/charts/internal/timeRangeSelectionMath.pure";

/**
 * In-progress window shared by charts that receive the same object.
 * Subscribers redraw the band without rendering the rest of the page.
 */
export type ChartTimeRangeSync = {
  getSelection: () => { from: Date; to: Date } | null;
  subscribe: (listener: () => void) => () => void;
  onSelectionChange: (selection: { from: Date; to: Date } | null) => void;
};

function createLocalTimeRangeSync(): ChartTimeRangeSync {
  let selection: { from: Date; to: Date } | null = null;
  const listeners = new Set<() => void>();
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
      listeners.forEach((listener) => listener());
    },
  };
}

export const timeRangeSelectionPointerStyle = {
  cursor: "crosshair",
  touchAction: "pan-y",
} as const;

const getNothing = () => null;

function toSelection(range: { from: Date; to: Date } | null) {
  if (!range) return null;
  const startMs = range.from.getTime();
  const endMs = range.to.getTime();
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs <= startMs
  ) {
    return null;
  }
  return { startMs, endMs };
}

/**
 * Pointer gesture for a time-series plot. The chart writes the current
 * extent into `extentRef` each render. Without `onTimeRangeSelect` this is
 * a no-op. Horizontal travel selects a range. Vertical travel stays a page
 * scroll. `timeRangeSync` draws the same window on every chart that shares it.
 */
export function useChartTimeRangeSelect(
  onTimeRangeSelect: ((range: { from: Date; to: Date }) => void) | undefined,
  timeRangeSync: ChartTimeRangeSync | undefined,
  onDragStart: () => void,
) {
  const [localSync] = useState(createLocalTimeRangeSync);
  const sync = timeRangeSync ?? localSync;
  const extentRef = useRef<TimeExtent | null>(null);
  const dragActiveRef = useRef(false);
  const detachRef = useRef<(() => void) | null>(null);
  const onDragStartRef = useRef(onDragStart);
  onDragStartRef.current = onDragStart;
  const onTimeRangeSelectRef = useRef(onTimeRangeSelect);
  onTimeRangeSelectRef.current = onTimeRangeSelect;
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const range = useSyncExternalStore(
    sync.subscribe,
    sync.getSelection,
    getNothing,
  );

  useEffect(() => () => detachRef.current?.(), []);

  const onPointerDown = useCallback((event: ReactPointerEvent<SVGElement>) => {
    const commit = onTimeRangeSelectRef.current;
    if (!commit || event.button !== 0 || !event.isPrimary) return;
    if (dragActiveRef.current) return;
    const svg = event.currentTarget.ownerSVGElement;
    const extent = extentRef.current;
    if (!svg || !extent || extent.endMs <= extent.startMs) return;
    const originX = event.clientX - svg.getBoundingClientRect().left;
    const originClientX = event.clientX;
    const originClientY = event.clientY;
    const pointerId = event.pointerId;
    let phase: "pending" | "select" = "pending";
    let lastClientX = originClientX;
    let lastX = originX;
    let detach = () => {};

    const cancel = () => {
      syncRef.current.onSelectionChange(null);
      detach();
    };
    const onKey = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== "Escape") return;
      keyEvent.preventDefault();
      cancel();
    };
    const onMove = (moveEvent: PointerEvent) => {
      lastClientX = moveEvent.clientX;
      lastX = moveEvent.clientX - svg.getBoundingClientRect().left;
      const dx = moveEvent.clientX - originClientX;
      const dy = moveEvent.clientY - originClientY;
      if (phase === "pending") {
        const intent = gestureIntent(dx, dy);
        if (intent === "pending") return;
        if (intent === "scroll") {
          detach();
          return;
        }
        phase = "select";
        dragActiveRef.current = true;
        onDragStartRef.current();
        try {
          svg.setPointerCapture(pointerId);
        } catch {
          // The pointer can end between the move and the capture call.
        }
        moveEvent.preventDefault();
      }
      const currentExtent = extentRef.current;
      const next = currentExtent
        ? selectionFromDrag({
            originX,
            currentX: lastX,
            clientSpan: Math.abs(lastClientX - originClientX),
            extent: currentExtent,
          })
        : null;
      syncRef.current.onSelectionChange(
        next
          ? { from: new Date(next.startMs), to: new Date(next.endMs) }
          : null,
      );
    };
    const onUp = () => {
      const currentExtent = extentRef.current;
      if (phase === "select" && currentExtent) {
        const next = selectionFromDrag({
          originX,
          currentX: lastX,
          clientSpan: Math.abs(lastClientX - originClientX),
          extent: currentExtent,
        });
        if (next) {
          commit({
            from: new Date(next.startMs),
            to: new Date(next.endMs),
          });
        }
      }
      cancel();
    };
    // Before the drag is captured, leaving the chart drops the gesture so a
    // released pointer outside the plot cannot leave listeners attached.
    const onLeave = () => {
      if (phase === "pending") detach();
    };
    detach = () => {
      svg.removeEventListener("pointermove", onMove);
      svg.removeEventListener("pointerup", onUp);
      svg.removeEventListener("pointercancel", cancel);
      svg.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("keydown", onKey);
      try {
        if (svg.hasPointerCapture(pointerId)) {
          svg.releasePointerCapture(pointerId);
        }
      } catch {
        // The pointer may already be gone when the gesture ends.
      }
      detachRef.current = null;
      dragActiveRef.current = false;
    };

    detachRef.current = detach;
    svg.addEventListener("pointermove", onMove);
    svg.addEventListener("pointerup", onUp);
    svg.addEventListener("pointercancel", cancel);
    svg.addEventListener("pointerleave", onLeave);
    window.addEventListener("keydown", onKey);
  }, []);

  return {
    armed: onTimeRangeSelect !== undefined,
    selection: onTimeRangeSelect ? toSelection(range) : null,
    dragActiveRef,
    extentRef,
    onPointerDown,
  };
}
