/* eslint-disable @typescript-eslint/no-use-before-define */
import { useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

import { type EventSessionTrace } from "@/src/features/sessions/sessionDetailPageTypes";
import {
  useInitialScrollPlacement,
  type InitialScrollPlacement,
} from "@/src/features/sessions/hooks/useInitialScrollPlacement";
import { useElementSize } from "@/src/hooks/useElementSize.pure";
import { STABLE_VIRTUAL_ROW_MEASUREMENT_CONFIG } from "@/src/features/sessions/stableVirtualRowMeasurementState";
import {
  getScrollOffsetForScrollSpyAnchor,
  getScrollSpyAnchor,
  useVirtualizedScrollSpy,
} from "@/src/hooks/useVirtualizedScrollSpy";

const SESSION_TIMELINE_OVERSCAN = 5;
const SESSION_TIMELINE_ANCHOR_RATIO = 0.2;
// Same 1rem inset the session sidebar uses (`p-4`).
const SESSION_TIMELINE_SCROLL_PADDING_PX = 16;
const SESSION_TIMELINE_SCROLL_TIME_CONSTANT_MS = 80;
const SESSION_TIMELINE_HIGHLIGHT_MS = 1_500;
function getInstantOpenScrollTop(
  feed: HTMLElement,
  index: number,
  measurements: readonly { start: number }[],
  totalSize: number,
  traceId: string,
  itemId: string,
) {
  const itemOffset = measurements[index]?.start;
  if (itemOffset === undefined) return undefined;
  const entry = Array.from(
    feed.querySelectorAll<HTMLElement>("[data-session-trace-id]"),
  ).find(
    (element) =>
      element.dataset.sessionTraceId === traceId &&
      (!element.dataset.sessionItemId ||
        element.dataset.sessionItemId === itemId),
  );
  const viewportHeight = feed.clientHeight;
  const contentEnd = measurements[index + 1]?.start ?? totalSize;
  const entryBottom = entry
    ? feed.scrollTop +
      entry.getBoundingClientRect().bottom -
      feed.getBoundingClientRect().top -
      feed.clientTop
    : contentEnd;
  const maxScrollOffset = Math.max(0, totalSize - viewportHeight);
  const showsEntireItem =
    contentEnd - itemOffset + SESSION_TIMELINE_SCROLL_PADDING_PX <=
    viewportHeight;
  const spyTop = getScrollOffsetForScrollSpyAnchor({
    anchor: itemOffset,
    viewportHeight,
    totalSize,
    endTransitionRatio: 0.2,
    viewportInset: viewportHeight * SESSION_TIMELINE_ANCHOR_RATIO,
  });
  // A turn that fits keeps its own bottom padding in view. A taller turn
  // aligns to the top with the same 1rem inset the sidebar uses.
  return showsEntireItem
    ? Math.min(maxScrollOffset, Math.max(spyTop, entryBottom - viewportHeight))
    : Math.max(
        0,
        Math.min(
          itemOffset - SESSION_TIMELINE_SCROLL_PADDING_PX,
          maxScrollOffset,
        ),
      );
}
export type SessionConversationTimelineScrollTarget = {
  itemId?: string;
  traceId: string;
  observationId: string;
  rowId?: string;
  requestId: number;
};

export function useSessionConversationTimelineController(
  traces: readonly { trace: Pick<EventSessionTrace, "id">; itemId?: string }[],
  onVisibleTraceIdsChange?: (traceIds: string[]) => void,
  initialTraceId?: string,
  // False while the opened turn and the rows above it are still loading.
  // The feed stays unrevealed so those height changes are not scrolled into view.
  contentReady = true,
) {
  const items = traces.map(({ trace, itemId }) => ({
    ...trace,
    id: itemId ?? trace.id,
  }));
  const [feedRef, feedSize] = useElementSize<HTMLDivElement>();
  const viewportHeight = feedSize
    ? (feedRef.current?.clientHeight ?? feedSize.height)
    : 0;
  const virtualizer = useVirtualizer({
    count: traces.length,
    getScrollElement: () => feedRef.current,
    estimateSize: () => 520,
    overscan: SESSION_TIMELINE_OVERSCAN,
    getItemKey: (index) =>
      traces[index]?.itemId ?? traces[index]?.trace.id ?? index,
    onChange: (instance) => {
      onVisibleTraceIdsChange?.([
        ...new Set(
          instance.getVirtualItems().flatMap((item) => {
            const traceId = traces[item.index]?.trace.id;
            return traceId ? [traceId] : [];
          }),
        ),
      ]);
    },
  });
  const { activeItemId, virtualItems } = useVirtualizedScrollSpy({
    items,
    virtualizer,
    scrollElementRef: feedRef,
    viewportHeight,
    endTransitionRatio: 0.2,
    viewportInset: viewportHeight * SESSION_TIMELINE_ANCHOR_RATIO,
  });
  const [selection, setSelection] = useState<{
    itemId: string;
    fallbackOffset?: number;
  } | null>(null);
  const navigationCleanupRef = useRef<(() => void) | null>(null);
  const highlightCleanupRef = useRef<(() => void) | null>(null);
  const latestTracesRef = useRef(traces);
  latestTracesRef.current = traces;
  const openedTraceIdRef = useRef<string | null>(null);
  const alignedScrollTopRef = useRef<number | null>(null);
  const releasedInitialScrollRef = useRef(false);
  const contentReadyRef = useRef(contentReady);
  contentReadyRef.current = contentReady;
  const revealRef = useRef<() => void>(() => {});
  const isPlacedRef = useRef(false);
  useEffect(
    () => () => {
      navigationCleanupRef.current?.();
      highlightCleanupRef.current?.();
    },
    [],
  );

  useEffect(() => {
    const feed = feedRef.current;
    const fallbackOffset = selection?.fallbackOffset;
    if (!feed || fallbackOffset === undefined) return;
    const clearFallback = () => {
      if (
        Math.abs(feed.scrollTop - fallbackOffset) >
        Math.min(96, feed.clientHeight * 0.1)
      ) {
        navigationCleanupRef.current?.();
        navigationCleanupRef.current = null;
        setSelection(null);
      }
    };
    feed.addEventListener("scroll", clearFallback, { passive: true });
    return () => feed.removeEventListener("scroll", clearFallback);
  }, [feedRef, selection]);

  const onSelect = (
    index: number,
    observationId?: string,
    rowId?: string,
    toolGroupId?: string,
    behavior?: "instant",
  ) => {
    highlightCleanupRef.current?.();
    highlightCleanupRef.current = null;
    navigationCleanupRef.current?.();
    navigationCleanupRef.current = null;
    setSelection(null);
    const feed = feedRef.current;
    const traceId = traces[index]?.trace.id;
    const itemId = traces[index]?.itemId ?? traceId;
    if (!feed || !traceId) return;
    if (!itemId) return;
    // A sidebar click while the entry skeleton is up is the user taking over.
    // Reveal the feed for that ease, and do not place the opened turn later.
    if (behavior !== "instant") {
      if (initialTraceId) openedTraceIdRef.current = initialTraceId;
      releasedInitialScrollRef.current = true;
      revealRef.current();
    }
    setSelection({ itemId });

    let frame = 0;
    let timeout = 0;
    let previousTarget: number | undefined;
    let stableSince = performance.now();
    let previousScrollTop = feed.scrollTop;
    let previousFrameTime = performance.now();
    let highlightedTarget: HTMLElement | null = null;
    const reduceMotion =
      behavior === "instant" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let stopped = false;
    const cleanup = () => {
      stopped = true;
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
      feed.removeEventListener("wheel", cancel);
      feed.removeEventListener("touchstart", cancel);
      feed.removeEventListener("pointerdown", cancel);
      feed.removeEventListener("keydown", cancelOnKey);
    };
    const cancel = () => {
      cleanup();
      releasedInitialScrollRef.current = true;
      if (behavior === "instant") revealRef.current();
      highlightCleanupRef.current?.();
      navigationCleanupRef.current = null;
      feed.scrollTo({ top: feed.scrollTop, behavior: "instant" });
      setSelection(null);
    };
    const cancelOnKey = (event: KeyboardEvent) => {
      if (
        [
          "ArrowUp",
          "ArrowDown",
          "PageUp",
          "PageDown",
          "Home",
          "End",
          " ",
        ].includes(event.key) &&
        !(
          event.target instanceof HTMLElement &&
          event.target.closest("input, textarea, [contenteditable=true]")
        )
      ) {
        cancel();
      }
    };
    feed.addEventListener("wheel", cancel, { passive: true });
    feed.addEventListener("touchstart", cancel, { passive: true });
    feed.addEventListener("pointerdown", cancel, { passive: true });
    feed.addEventListener("keydown", cancelOnKey);
    navigationCleanupRef.current = cleanup;

    const correctPosition = () => {
      if (stopped) return;
      const currentTraces = latestTracesRef.current;
      let currentIndex = currentTraces.findIndex(
        (item) => (item.itemId ?? item.trace.id) === itemId,
      );
      // A loading placeholder can split into independently virtualized threads.
      if (currentIndex === -1 && itemId === traceId) {
        currentIndex = currentTraces.findIndex(
          (item) => item.trace.id === traceId,
        );
      }
      if (currentIndex === -1) {
        cleanup();
        highlightCleanupRef.current?.();
        navigationCleanupRef.current = null;
        setSelection(null);
        return;
      }
      const currentItemId = currentTraces[currentIndex]!.itemId ?? traceId;
      const entry = Array.from(
        feed.querySelectorAll<HTMLElement>("[data-session-trace-id]"),
      ).find(
        (element) =>
          element.dataset.sessionTraceId === traceId &&
          (!element.dataset.sessionItemId ||
            element.dataset.sessionItemId === currentItemId),
      );
      const row =
        entry && (rowId || observationId)
          ? Array.from(
              entry.querySelectorAll<HTMLElement>(
                "[data-session-transcript-row-id], [data-session-observation-id]",
              ),
            ).find((element) =>
              rowId
                ? element.dataset.sessionTranscriptRowId === rowId
                : element.dataset.sessionObservationId === observationId,
            )
          : undefined;
      const mountedTarget = rowId || observationId ? row : entry;
      const highlightTarget = toolGroupId
        ? Array.from(
            entry?.querySelectorAll<HTMLElement>(
              "[data-session-tool-group-id]",
            ) ?? [],
          ).find(
            (element) => element.dataset.sessionToolGroupId === toolGroupId,
          )
        : mountedTarget;
      const measurements = virtualizer.measurementsCache;
      const itemOffset = measurements[currentIndex]?.start;
      if (itemOffset === undefined) {
        frame = window.requestAnimationFrame(correctPosition);
        return;
      }
      const anchor = row
        ? feed.scrollTop +
          row.getBoundingClientRect().top -
          feed.getBoundingClientRect().top -
          feed.clientTop
        : itemOffset;
      const viewportHeight = feed.clientHeight;
      const totalSize = virtualizer.getTotalSize();
      const spyTop = getScrollOffsetForScrollSpyAnchor({
        anchor,
        viewportHeight,
        totalSize,
        endTransitionRatio: 0.2,
        viewportInset: viewportHeight * SESSION_TIMELINE_ANCHOR_RATIO,
      });
      // The opened turn jumps into place. Sidebar clicks keep the scroll-spy
      // anchor.
      const top =
        behavior === "instant"
          ? (getInstantOpenScrollTop(
              feed,
              currentIndex,
              measurements,
              totalSize,
              traceId,
              currentItemId,
            ) ?? spyTop)
          : spyTop;
      const targetChanged =
        previousTarget === undefined || Math.abs(previousTarget - top) > 1;
      if (targetChanged) {
        previousTarget = top;
        stableSince = performance.now();
      }
      const now = performance.now();
      const elapsed = Math.max(0, now - previousFrameTime);
      previousFrameTime = now;
      // Retarget each frame as virtual rows mount and resize, without restarting
      // a browser smooth-scroll animation or relying on estimated row heights.
      const distance = top - feed.scrollTop;
      // Integer scroll positions would otherwise stall on subpixel steps.
      const step = Math.min(
        Math.abs(distance),
        Math.max(
          elapsed > 0 ? 1 : 0,
          Math.abs(distance) *
            (1 - Math.exp(-elapsed / SESSION_TIMELINE_SCROLL_TIME_CONSTANT_MS)),
        ),
      );
      const nextTop =
        reduceMotion || Math.abs(distance) <= 1
          ? top
          : feed.scrollTop + Math.sign(distance) * step;
      if (reduceMotion ? targetChanged : nextTop !== feed.scrollTop) {
        feed.scrollTo({ top: nextTop, behavior: "instant" });
        if (behavior === "instant") alignedScrollTopRef.current = nextTop;
      }
      // Instant placement opens the trace already in view. A highlight there
      // paints the whole wrapper grey for the navigation animation.
      if (
        behavior !== "instant" &&
        highlightTarget &&
        highlightTarget !== highlightedTarget
      ) {
        const targetBounds = highlightTarget.getBoundingClientRect();
        const viewportTop = feed.getBoundingClientRect().top + feed.clientTop;
        if (
          targetBounds.bottom > viewportTop &&
          targetBounds.top < viewportTop + feed.clientHeight
        ) {
          highlightCleanupRef.current?.();
          highlightedTarget = highlightTarget;
          highlightTarget.dataset.sessionNavigationHighlight = "";
          const clearHighlight = () => {
            highlightTarget.removeAttribute(
              "data-session-navigation-highlight",
            );
            window.clearTimeout(highlightTimeout);
            highlightCleanupRef.current = null;
          };
          const highlightTimeout = window.setTimeout(
            clearHighlight,
            SESSION_TIMELINE_HIGHLIGHT_MS,
          );
          highlightCleanupRef.current = clearHighlight;
        }
      }
      if (
        virtualizer.isScrolling ||
        Math.abs(previousScrollTop - feed.scrollTop) > 0.5
      ) {
        previousScrollTop = feed.scrollTop;
        stableSince = performance.now();
      }
      if (
        mountedTarget &&
        Math.abs(feed.scrollTop - top) <= 1 &&
        performance.now() - stableSince >=
          STABLE_VIRTUAL_ROW_MEASUREMENT_CONFIG.scrollIdleMs + 50
      ) {
        const actualAnchor = getScrollSpyAnchor({
          scrollOffset: feed.scrollTop,
          viewportHeight,
          totalSize,
          endTransitionRatio: 0.2,
          viewportInset: viewportHeight * SESSION_TIMELINE_ANCHOR_RATIO,
        });
        const nextOffset = measurements[currentIndex + 1]?.start ?? totalSize;
        const minimumAnchor = getScrollSpyAnchor({
          scrollOffset: 0,
          viewportHeight,
          totalSize,
          endTransitionRatio: 0.2,
          viewportInset: viewportHeight * SESSION_TIMELINE_ANCHOR_RATIO,
        });
        const maximumAnchor = getScrollSpyAnchor({
          scrollOffset: Math.max(0, totalSize - viewportHeight),
          viewportHeight,
          totalSize,
          endTransitionRatio: 0.2,
          viewportInset: viewportHeight * SESSION_TIMELINE_ANCHOR_RATIO,
        });
        const canRepresentSelection =
          itemOffset <= maximumAnchor && nextOffset > minimumAnchor;
        if (canRepresentSelection && actualAnchor < itemOffset) {
          // Browser scroll positions can round just below an entry boundary.
          feed.scrollTo({
            top: Math.min(top + 1, Math.max(0, totalSize - viewportHeight)),
            behavior: "instant",
          });
        }
        cleanup();
        navigationCleanupRef.current = null;
        if (behavior === "instant" && contentReadyRef.current) {
          revealRef.current();
        }
        if (
          !canRepresentSelection &&
          (actualAnchor < itemOffset || actualAnchor >= nextOffset)
        ) {
          setSelection({
            itemId: currentItemId,
            fallbackOffset: feed.scrollTop,
          });
        } else {
          setSelection(null);
        }
        return;
      }
      frame = window.requestAnimationFrame(correctPosition);
    };
    timeout = window.setTimeout(cancel, 5_000);
    correctPosition();
  };

  const selectedItem = selection
    ? (traces.find(
        (item) => (item.itemId ?? item.trace.id) === selection.itemId,
      ) ?? traces.find((item) => item.trace.id === selection.itemId))
    : undefined;
  const selectedIndex = selectedItem ? traces.indexOf(selectedItem) : -1;
  const selectedStart = virtualizer.measurementsCache[selectedIndex]?.start;
  const totalSize = virtualizer.getTotalSize();
  const selectedEnd =
    virtualizer.measurementsCache[selectedIndex + 1]?.start ?? totalSize;
  const minimumAnchor = getScrollSpyAnchor({
    scrollOffset: 0,
    viewportHeight,
    totalSize,
    endTransitionRatio: 0.2,
    viewportInset: viewportHeight * SESSION_TIMELINE_ANCHOR_RATIO,
  });
  const maximumAnchor = getScrollSpyAnchor({
    scrollOffset: Math.max(0, totalSize - viewportHeight),
    viewportHeight,
    totalSize,
    endTransitionRatio: 0.2,
    viewportInset: viewportHeight * SESSION_TIMELINE_ANCHOR_RATIO,
  });
  const fallbackIsNeeded =
    selectedStart !== undefined &&
    (selectedStart > maximumAnchor || selectedEnd <= minimumAnchor);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const openedTraceListKey = traces.map((item) => item.trace.id).join("\0");
  const openedTraceTotalSize = virtualizer.getTotalSize();
  const openedTraceIndex = initialTraceId
    ? latestTracesRef.current.findIndex(
        (item) => item.trace.id === initialTraceId,
      )
    : -1;
  const openedTraceStart =
    virtualizer.measurementsCache[openedTraceIndex]?.start;
  const placeOpenedTurn = (timedOut: boolean): InitialScrollPlacement => {
    if (!contentReady) return "wait";
    const feed = feedRef.current;
    // A scroll away from the top before the opened turn is placed is the
    // user. The controller's own jump also leaves scrollTop past 1px, and
    // that must still be allowed to follow row growth until the feed is shown.
    if (
      timedOut &&
      initialTraceId &&
      openedTraceIdRef.current === null &&
      (releasedInitialScrollRef.current ||
        (feed !== null && Math.abs(feed.scrollTop) > 1))
    ) {
      releasedInitialScrollRef.current = true;
      openedTraceIdRef.current = initialTraceId;
      return "show";
    }
    const hideAgain =
      timedOut &&
      initialTraceId !== undefined &&
      openedTraceIdRef.current === null;
    if (!initialTraceId) return "show";
    // A missing feed cannot be placed. Hiding here would put the error
    // fallback back behind the skeleton after the timeout.
    if (!feed) return "show";
    const currentTraces = latestTracesRef.current;
    const index = currentTraces.findIndex(
      (item) => item.trace.id === initialTraceId,
    );
    if (index < 0) return "show";
    if (
      openedTraceIdRef.current !== null &&
      openedTraceIdRef.current !== initialTraceId
    ) {
      return "show";
    }
    if (openedTraceIdRef.current === null) {
      openedTraceIdRef.current = initialTraceId;
      onSelectRef.current(index, undefined, undefined, undefined, "instant");
      alignedScrollTopRef.current = feed.scrollTop;
      return hideAgain ? "hide" : "wait";
    }
    // Once the feed is visible, a later row resize must not pull the scroll.
    if (isPlacedRef.current) return "show";
    if (
      releasedInitialScrollRef.current ||
      alignedScrollTopRef.current === null
    ) {
      return "wait";
    }
    if (Math.abs(feed.scrollTop - alignedScrollTopRef.current) > 1) {
      releasedInitialScrollRef.current = true;
      return "wait";
    }
    const item = currentTraces[index];
    if (!item) return "wait";
    const nextTop = getInstantOpenScrollTop(
      feed,
      index,
      virtualizer.measurementsCache,
      virtualizer.getTotalSize(),
      item.trace.id,
      item.itemId ?? item.trace.id,
    );
    if (nextTop !== undefined && Math.abs(nextTop - feed.scrollTop) > 1) {
      feed.scrollTo({ top: nextTop, behavior: "instant" });
      alignedScrollTopRef.current = feed.scrollTop;
    }
    return hideAgain ? "hide" : "wait";
  };
  const { isPlaced: entrySettled, reveal } = useInitialScrollPlacement({
    targetId: initialTraceId,
    revision: `${contentReady}:${openedTraceListKey}:${openedTraceTotalSize}:${openedTraceStart}`,
    attempt: placeOpenedTurn,
  });
  isPlacedRef.current = entrySettled;
  revealRef.current = reveal;
  useEffect(() => {
    const feed = feedRef.current;
    // The fallback reveal shows the feed while the opened turn is still
    // unplaced. Keep listening until that placement, including a gesture
    // that does not move scrollTop.
    if (!feed || openedTraceIdRef.current !== null) return;
    const takeOver = () => {
      releasedInitialScrollRef.current = true;
    };
    feed.addEventListener("wheel", takeOver, { passive: true });
    feed.addEventListener("touchstart", takeOver, { passive: true });
    feed.addEventListener("pointerdown", takeOver);
    feed.addEventListener("keydown", takeOver);
    return () => {
      feed.removeEventListener("wheel", takeOver);
      feed.removeEventListener("touchstart", takeOver);
      feed.removeEventListener("pointerdown", takeOver);
      feed.removeEventListener("keydown", takeOver);
    };
  }, [entrySettled, feedRef, openedTraceListKey]);
  return {
    activeItemId:
      selection &&
      selectedItem &&
      (selection.fallbackOffset === undefined || fallbackIsNeeded)
        ? (selectedItem.itemId ?? selectedItem.trace.id)
        : (activeItemId ?? null),
    feedRef,
    onSelect,
    entrySettled,
    virtualItems,
    virtualizer,
  };
}

export type SessionConversationTimelineController = ReturnType<
  typeof useSessionConversationTimelineController
>;
