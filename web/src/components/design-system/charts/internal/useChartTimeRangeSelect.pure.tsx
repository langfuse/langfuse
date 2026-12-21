"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from "react";

import {
  gestureIntent,
  selectionFromDrag,
  type TimeExtent,
} from "@/src/components/design-system/charts/internal/timeRangeSelectionMath.pure";

/**
 * Shared drag controller for every time-series chart on one dashboard.
 * The dashboard owns the store. Charts subscribe, so a drag updates the band
 * without rendering the page again.
 */
export type ChartTimeRangeSelection = {
  getSelection: () => { from: Date; to: Date } | null;
  subscribe: (listener: () => void) => () => void;
  setSelection: (selection: { from: Date; to: Date } | null) => void;
  commit: (range: { from: Date; to: Date }) => void;
};

export const timeRangeSelectionPointerStyle = {
  cursor: "crosshair",
  touchAction: "pan-y",
} as const;

const subscribeNothing = () => () => {};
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
 * extent into `extentRef` each render. Without a controller this is a no-op.
 * Horizontal travel selects a range. Vertical travel stays a page scroll.
 */
export function useChartTimeRangeSelect(
  timeRangeSelection: ChartTimeRangeSelection | undefined,
  onDragStart: () => void,
) {
  const extentRef = useRef<TimeExtent | null>(null);
  const dragActiveRef = useRef(false);
  const detachRef = useRef<(() => void) | null>(null);
  const onDragStartRef = useRef(onDragStart);
  onDragStartRef.current = onDragStart;
  const range = useSyncExternalStore(
    timeRangeSelection?.subscribe ?? subscribeNothing,
    timeRangeSelection?.getSelection ?? getNothing,
    getNothing,
  );

  useEffect(() => () => detachRef.current?.(), []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<SVGElement>) => {
      if (!timeRangeSelection || event.button !== 0 || !event.isPrimary) return;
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
        timeRangeSelection.setSelection(null);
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
        timeRangeSelection.setSelection(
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
            timeRangeSelection.commit({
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
    },
    [timeRangeSelection],
  );

  return {
    armed: timeRangeSelection !== undefined,
    selection: timeRangeSelection ? toSelection(range) : null,
    dragActiveRef,
    extentRef,
    onPointerDown,
  };
}
