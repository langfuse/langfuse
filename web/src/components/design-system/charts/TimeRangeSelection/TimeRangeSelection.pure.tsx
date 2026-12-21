"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";

import {
  gestureIntent,
  selectionFromDrag,
  type TimeExtent,
  type TimeSelection,
} from "@/src/components/design-system/charts/internal/timeRangeSelectionMath.pure";

type TimeRangeSelect = (range: { from: Date; to: Date }) => void;

type SelectionStore = {
  getSnapshot: () => TimeSelection | null;
  subscribe: (listener: () => void) => () => void;
  setSelection: (next: TimeSelection | null) => void;
  commit: (range: TimeSelection) => void;
  bindCancel: (cancel: (() => void) | null) => void;
  cancelGesture: () => void;
  isGesturing: () => boolean;
};

const TimeRangeSelectionContext = createContext<SelectionStore | null>(null);

const subscribeNothing = () => () => {};
const getNothing = () => null;

function createSelectionStore(
  onTimeRangeSelectRef: RefObject<TimeRangeSelect>,
): SelectionStore {
  let selection: TimeSelection | null = null;
  let cancelGesture: (() => void) | null = null;
  const listeners = new Set<() => void>();
  const emit = () => {
    listeners.forEach((listener) => listener());
  };
  return {
    getSnapshot: () => selection,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setSelection: (next) => {
      if (
        selection?.startMs === next?.startMs &&
        selection?.endMs === next?.endMs
      ) {
        return;
      }
      selection = next;
      emit();
    },
    commit: (range) => {
      const startMs = Math.min(range.startMs, range.endMs);
      const endMs = Math.max(range.startMs, range.endMs);
      if (endMs <= startMs) return;
      onTimeRangeSelectRef.current({
        from: new Date(startMs),
        to: new Date(endMs),
      });
    },
    bindCancel: (cancel) => {
      cancelGesture = cancel;
    },
    cancelGesture: () => {
      const cancel = cancelGesture;
      cancelGesture = null;
      cancel?.();
    },
    isGesturing: () => cancelGesture !== null,
  };
}

/**
 * Dashboard-level selection. While one chart is dragged, every time-series
 * chart under this provider reads the same window and draws it.
 */
export function TimeRangeSelection({
  children,
  onTimeRangeSelect,
}: {
  children: ReactNode;
  onTimeRangeSelect: TimeRangeSelect;
}) {
  const onTimeRangeSelectRef = useRef(onTimeRangeSelect);
  onTimeRangeSelectRef.current = onTimeRangeSelect;
  const [store] = useState(() => createSelectionStore(onTimeRangeSelectRef));
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !store.isGesturing()) return;
      event.preventDefault();
      store.cancelGesture();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store]);
  return (
    <TimeRangeSelectionContext.Provider value={store}>
      {children}
    </TimeRangeSelectionContext.Provider>
  );
}

export const timeRangeSelectionPointerStyle = {
  cursor: "crosshair",
  touchAction: "pan-y",
} as const;

/**
 * Pointer gesture for a time-series plot. The chart writes the current
 * extent into `extentRef` each render. Outside a provider this is a no-op.
 * Horizontal travel selects a range. Vertical travel stays a page scroll.
 */
export function useTimeRangeSelection(onDragStart: () => void) {
  const store = useContext(TimeRangeSelectionContext);
  const extentRef = useRef<TimeExtent | null>(null);
  const dragActiveRef = useRef(false);
  const detachRef = useRef<(() => void) | null>(null);
  const onDragStartRef = useRef(onDragStart);
  onDragStartRef.current = onDragStart;
  const selection = useSyncExternalStore(
    store?.subscribe ?? subscribeNothing,
    store?.getSnapshot ?? getNothing,
    getNothing,
  );

  useEffect(() => () => detachRef.current?.(), []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<SVGElement>) => {
      if (!store || event.button !== 0 || !event.isPrimary) return;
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
        store.setSelection(null);
        detach();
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
        store.setSelection(
          currentExtent
            ? selectionFromDrag({
                originX,
                currentX: lastX,
                clientSpan: Math.abs(lastClientX - originClientX),
                extent: currentExtent,
              })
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
          if (next) store.commit(next);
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
        try {
          if (svg.hasPointerCapture(pointerId)) {
            svg.releasePointerCapture(pointerId);
          }
        } catch {
          // The pointer may already be gone when the gesture ends.
        }
        store.bindCancel(null);
        detachRef.current = null;
        dragActiveRef.current = false;
      };

      detachRef.current = detach;
      store.bindCancel(cancel);
      svg.addEventListener("pointermove", onMove);
      svg.addEventListener("pointerup", onUp);
      svg.addEventListener("pointercancel", cancel);
      svg.addEventListener("pointerleave", onLeave);
    },
    [store],
  );

  return {
    armed: store !== null,
    selection: store ? selection : null,
    dragActiveRef,
    extentRef,
    onPointerDown,
  };
}
