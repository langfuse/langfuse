import {
  useCallback,
  useEffect,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
} from "react";

import useLocalStorage from "@/src/components/useLocalStorage";

/** The docked width until the user drags it, and the narrowest it gets. */
const IN_APP_AGENT_DOCK_MIN_WIDTH_PX = 400;
/** What the page beside the docked window always keeps. */
export const IN_APP_AGENT_DOCK_MIN_PAGE_WIDTH_PX = 360;

const DOCK_WIDTH_STORAGE_KEY = "inAppAgentDockWidthPx";
const KEYBOARD_STEP_PX = 16;

type DockResizeTrigger = "drag" | "keyboard";

function clampDockWidth(widthPx: number, maxWidthPx: number) {
  return Math.min(
    Math.max(Math.round(widthPx), IN_APP_AGENT_DOCK_MIN_WIDTH_PX),
    Math.max(maxWidthPx, IN_APP_AGENT_DOCK_MIN_WIDTH_PX),
  );
}

/** The row the window shares with the page. */
function dockRow(handle: HTMLElement) {
  return handle.parentElement?.parentElement ?? null;
}

/** The widest the window gets inside its row. */
function maxDockWidthPx(handle: HTMLElement) {
  return (
    (dockRow(handle)?.clientWidth ?? 0) - IN_APP_AGENT_DOCK_MIN_PAGE_WIDTH_PX
  );
}

/**
 * Width of the docked assistant window, dragged from its left edge and kept
 * per browser. The handle must be a direct child of the window frame.
 */
export function useInAppAgentDockWidth({
  onResized,
}: {
  /** Once per finished drag or arrow-key step that changed the width. */
  onResized?: (widthPx: number, trigger: DockResizeTrigger) => void;
} = {}) {
  const [storedWidthPx, setStoredWidthPx] = useLocalStorage<number>(
    DOCK_WIDTH_STORAGE_KEY,
    IN_APP_AGENT_DOCK_MIN_WIDTH_PX,
  );
  const [drag, setDrag] = useState<{
    pointerId: number;
    startClientX: number;
    startWidthPx: number;
    maxWidthPx: number;
    widthPx: number;
  } | null>(null);

  const [maxWidthPx, setMaxWidthPx] = useState<number | null>(null);

  const measureHandle = useCallback((handle: HTMLElement | null) => {
    const row = handle ? dockRow(handle) : null;
    if (!handle || !row) {
      return;
    }

    const measure = () => {
      setMaxWidthPx(maxDockWidthPx(handle));
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(measure);
    observer.observe(row);

    return () => {
      observer.disconnect();
    };
  }, []);

  // A width kept from a wider window stays stored and shows capped, so it
  // comes back when the window grows again.
  const shownWidthPx = clampDockWidth(
    Number.isFinite(storedWidthPx)
      ? storedWidthPx
      : IN_APP_AGENT_DOCK_MIN_WIDTH_PX,
    maxWidthPx ?? Number.POSITIVE_INFINITY,
  );
  const widthPx = drag?.widthPx ?? shownWidthPx;
  const isResizing = drag !== null;

  // The page keeps its text unselected and the resize cursor while the pointer
  // runs off the handle.
  useEffect(() => {
    if (!isResizing) {
      return;
    }

    document.body.style.userSelect = "none";
    document.body.style.cursor = "ew-resize";

    return () => {
      document.body.style.removeProperty("user-select");
      document.body.style.removeProperty("cursor");
    };
  }, [isResizing]);

  const handlePointerDown = (event: PointerEvent<HTMLElement>) => {
    const frame = event.currentTarget.parentElement;
    if (event.button !== 0 || !frame) {
      return;
    }

    // The capture keeps the moves coming when the pointer runs ahead of the
    // handle.
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const startWidthPx = frame.offsetWidth;
    setDrag({
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startWidthPx,
      maxWidthPx: maxDockWidthPx(event.currentTarget),
      widthPx: startWidthPx,
    });
  };

  const handlePointerMove = (event: PointerEvent<HTMLElement>) => {
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }

    // Docked right: moving left widens.
    setDrag({
      ...drag,
      widthPx: clampDockWidth(
        drag.startWidthPx + drag.startClientX - event.clientX,
        drag.maxWidthPx,
      ),
    });
  };

  const handlePointerUp = (event: PointerEvent<HTMLElement>) => {
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }

    setDrag(null);
    if (drag.widthPx !== shownWidthPx) {
      setStoredWidthPx(drag.widthPx);
      onResized?.(drag.widthPx, "drag");
    }
  };

  // An interrupted gesture keeps the width it started from.
  const handlePointerCancel = () => {
    setDrag(null);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }

    event.preventDefault();
    const nextWidthPx = clampDockWidth(
      shownWidthPx +
        (event.key === "ArrowLeft" ? KEYBOARD_STEP_PX : -KEYBOARD_STEP_PX),
      maxDockWidthPx(event.currentTarget),
    );
    if (nextWidthPx !== shownWidthPx) {
      setStoredWidthPx(nextWidthPx);
      onResized?.(nextWidthPx, "keyboard");
    }
  };

  const resizeHandleProps = {
    role: "separator",
    "aria-orientation": "vertical",
    "aria-label": "Resize Halo",
    "aria-valuemin": IN_APP_AGENT_DOCK_MIN_WIDTH_PX,
    "aria-valuemax": Math.max(
      maxWidthPx ?? widthPx,
      IN_APP_AGENT_DOCK_MIN_WIDTH_PX,
    ),
    "aria-valuenow": widthPx,
    tabIndex: 0,
    ref: measureHandle,
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: handlePointerUp,
    onPointerCancel: handlePointerCancel,
    onLostPointerCapture: handlePointerCancel,
    onKeyDown: handleKeyDown,
  } satisfies HTMLAttributes<HTMLElement> & { ref: Ref<HTMLElement> };

  return { widthPx, isResizing, resizeHandleProps };
}
