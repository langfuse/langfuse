import { type RefObject, useEffect, useState } from "react";
import { type ReportTocItem } from "../fns/extractReportTocItems";
import { shouldShowReportToc } from "../fns/shouldShowReportToc";

type MeasuredVisibility = {
  contentKey: string;
  shouldShow: boolean;
};

function findElementById(
  container: HTMLElement,
  id: string,
): HTMLElement | null {
  const escapedId = id.replace(/["\\]/g, "\\$&");
  return container.querySelector<HTMLElement>(`[id="${escapedId}"]`);
}

function measureVerticalSpanPx(
  container: HTMLElement,
  items: ReportTocItem[],
): number | null {
  if (items.length < 2) return null;
  const first = findElementById(container, items[0].id);
  const last = findElementById(container, items[items.length - 1].id);
  if (!first || !last) return null;
  return Math.abs(
    last.getBoundingClientRect().top - first.getBoundingClientRect().top,
  );
}

export function useShouldShowReportToc(
  containerRef: RefObject<HTMLElement | null>,
  items: ReportTocItem[],
  contentKey: string | undefined,
): boolean {
  const [visibility, setVisibility] = useState<MeasuredVisibility | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || contentKey === undefined || items.length < 2) return;

    let frameId: number | null = null;
    const syncVisibility = () => {
      const nextShouldShow = shouldShowReportToc({
        itemCount: items.length,
        scrollHeight: container.scrollHeight,
        clientHeight: container.clientHeight,
        verticalSpanPx:
          items.length === 2 ? measureVerticalSpanPx(container, items) : null,
      });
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
  }, [containerRef, items, contentKey]);

  return (
    contentKey !== undefined &&
    items.length >= 2 &&
    visibility?.contentKey === contentKey &&
    visibility.shouldShow
  );
}
