import { type RefObject, useEffect, useState } from "react";

export function useIsScrollable(
  containerRef: RefObject<HTMLElement | null>,
  contentKey: string | undefined,
): boolean {
  const [isScrollable, setIsScrollable] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || contentKey === undefined) return;

    let frameId: number | null = null;
    const syncScrollable = () => {
      const nextIsScrollable =
        container.clientHeight === 0 ||
        container.scrollHeight > container.clientHeight + 2;
      setIsScrollable((current) =>
        current === nextIsScrollable ? current : nextIsScrollable,
      );
    };

    const scheduleSync = () => {
      if (frameId !== null) return;
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        syncScrollable();
      });
    };

    syncScrollable();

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
  }, [containerRef, contentKey]);

  return contentKey !== undefined && isScrollable;
}
