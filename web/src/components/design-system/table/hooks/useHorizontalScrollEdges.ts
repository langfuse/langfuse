import { useCallback, useState, useSyncExternalStore } from "react";

const getServerSnapshot = () => false;

/**
 * Tracks whether a horizontal scroll container hides content past its start or
 * end edge, so pinned columns can show a separator only while content scrolls
 * beneath them. Re-measures on scroll and when the container or its content
 * resizes.
 */
export function useHorizontalScrollEdges<TElement extends HTMLElement>() {
  const [element, setElement] = useState<TElement | null>(null);
  const register = useCallback((element: TElement | null) => {
    setElement(element);
  }, []);

  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!element) return () => {};

      element.addEventListener("scroll", onChange, { passive: true });
      const resizeObserver =
        typeof ResizeObserver === "undefined"
          ? null
          : new ResizeObserver(onChange);
      resizeObserver?.observe(element);
      if (element.firstElementChild) {
        resizeObserver?.observe(element.firstElementChild);
      }

      return () => {
        element.removeEventListener("scroll", onChange);
        resizeObserver?.disconnect();
      };
    },
    [element],
  );

  const start = useSyncExternalStore(
    subscribe,
    () => (element ? element.scrollLeft > 0 : false),
    getServerSnapshot,
  );
  const end = useSyncExternalStore(
    subscribe,
    // Fractional scroll positions can leave a sub-pixel gap at the end.
    () =>
      element
        ? element.scrollLeft < element.scrollWidth - element.clientWidth - 1
        : false,
    getServerSnapshot,
  );

  return { register, start, end };
}
