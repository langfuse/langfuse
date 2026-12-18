import { useCallback, useEffect, useRef, useState } from "react";

const SCROLL_EDGE_THRESHOLD_PX = 10;

/**
 * Holds an element in state without treating a same-turn callback-ref
 * detach as unmount. React 19 calls the previous callback with null when
 * its identity changes, then attaches the next one; deferring the null
 * keeps observers and layout measurements on the surviving node.
 */
export function useDeferredElementRef<TElement extends HTMLElement>() {
  const nodeRef = useRef<TElement | null>(null);
  const [element, setElement] = useState<TElement | null>(null);
  const register = useCallback((next: TElement | null) => {
    nodeRef.current = next;
    if (next) {
      setElement((current) => (current === next ? current : next));
      return;
    }
    queueMicrotask(() => {
      if (nodeRef.current === null) {
        setElement((current) => (current === null ? current : null));
      }
    });
  }, []);
  return { element, register, nodeRef };
}

/**
 * Tracks whether a scroll container has hidden content above or below it.
 * Re-measures when the container resizes or its DOM content changes so callers
 * can render scroll affordances at the active edges.
 */
export function useScrollGradients<TElement extends HTMLElement>(
  enabled: boolean,
) {
  const { element, register } = useDeferredElementRef<TElement>();
  const [{ top, bottom }, setScrollGradients] = useState({
    top: false,
    bottom: false,
  });
  const recompute = useCallback(() => {
    if (!element || !enabled) return;

    const maxScrollTop = element.scrollHeight - element.clientHeight;
    const nextTop =
      maxScrollTop > SCROLL_EDGE_THRESHOLD_PX &&
      element.scrollTop > SCROLL_EDGE_THRESHOLD_PX;
    const nextBottom =
      maxScrollTop > SCROLL_EDGE_THRESHOLD_PX &&
      element.scrollTop < maxScrollTop - SCROLL_EDGE_THRESHOLD_PX;

    setScrollGradients((current) => {
      if (current.top === nextTop && current.bottom === nextBottom) {
        return current;
      }
      return { top: nextTop, bottom: nextBottom };
    });
  }, [element, enabled]);

  useEffect(() => {
    if (!element || !enabled) return;

    const update = () => recompute();
    update();

    const resizeObserver = new ResizeObserver(update);
    resizeObserver.observe(element);
    const mutationObserver = new MutationObserver(update);
    mutationObserver.observe(element, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    return () => {
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, [element, enabled, recompute]);

  return { register, recompute, top, bottom };
}
