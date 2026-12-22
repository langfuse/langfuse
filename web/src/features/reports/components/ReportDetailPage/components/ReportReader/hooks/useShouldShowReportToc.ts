import { type RefObject, useEffect, useState } from "react";
import { type ReportTocItem } from "../fns/extractReportTocItems";

const SCROLL_OVERFLOW_EPSILON_PX = 2;
const MIN_UNCONDITIONAL_TOC_ITEMS = 3;
const TWO_ITEM_MIN_SPAN_PX = 900;
const TWO_ITEM_MIN_VIEWPORT_RATIO = 1.25;

type MeasuredVisibility = {
  contentKey: string;
  shouldShow: boolean;
};

function measureVerticalSpanPx(
  sectionTargets: ReadonlyMap<string, HTMLElement>,
  items: ReportTocItem[],
): number | null {
  if (items.length < 2) return null;
  const first = sectionTargets.get(items[0].id);
  const last = sectionTargets.get(items[items.length - 1].id);
  if (!first || !last) return null;
  return Math.abs(
    last.getBoundingClientRect().top - first.getBoundingClientRect().top,
  );
}

function evaluateTocVisibility(
  container: HTMLElement,
  sectionTargets: ReadonlyMap<string, HTMLElement>,
  items: ReportTocItem[],
): boolean {
  if (items.length < 2) return false;
  if (
    container.clientHeight > 0 &&
    container.scrollHeight <=
      container.clientHeight + SCROLL_OVERFLOW_EPSILON_PX
  ) {
    return false;
  }
  if (items.length >= MIN_UNCONDITIONAL_TOC_ITEMS) return true;

  const verticalSpanPx = measureVerticalSpanPx(sectionTargets, items);
  if (verticalSpanPx === null) return false;

  const minDistancePx = Math.max(
    TWO_ITEM_MIN_SPAN_PX,
    container.clientHeight * TWO_ITEM_MIN_VIEWPORT_RATIO,
  );
  return verticalSpanPx >= minDistancePx;
}

export function useShouldShowReportToc(
  containerRef: RefObject<HTMLElement | null>,
  sectionTargetsRef: RefObject<ReadonlyMap<string, HTMLElement>>,
  items: ReportTocItem[],
  contentKey: string | undefined,
): boolean {
  const [visibility, setVisibility] = useState<MeasuredVisibility | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || contentKey === undefined || items.length < 2) return;

    let frameId: number | null = null;
    const syncVisibility = () => {
      const nextShouldShow = evaluateTocVisibility(
        container,
        sectionTargetsRef.current,
        items,
      );
      setVisibility((current) =>
        current?.contentKey === contentKey &&
        current.shouldShow === nextShouldShow
          ? current
          : { contentKey, shouldShow: nextShouldShow },
      );
    };

    const scheduleSync = () => {
      if (frameId !== null) return;
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        syncVisibility();
      });
    };

    syncVisibility();

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(scheduleSync)
        : null;
    if (resizeObserver) {
      resizeObserver.observe(container);
      for (const child of Array.from(container.children)) {
        resizeObserver.observe(child);
      }
    }

    return () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      resizeObserver?.disconnect();
    };
  }, [containerRef, sectionTargetsRef, items, contentKey]);

  return (
    contentKey !== undefined &&
    items.length >= 2 &&
    visibility?.contentKey === contentKey &&
    visibility.shouldShow
  );
}
