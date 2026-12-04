import { useEffect } from "react";

const SCROLLBAR_CLASS = "scrollbar-visible";
/** @internal */
export const SCROLLBAR_HIDE_DELAY_MS = 600;

/**
 * Marks a `scrollbar-visible` element with `data-scrolling` while it scrolls
 * and for a moment after. The utility paints the thumb only then.
 */
export function useAutoHideScrollbars() {
  useEffect(() => {
    const timers = new Map<Element, ReturnType<typeof setTimeout>>();

    const handleScroll = (event: Event) => {
      const element = event.target;
      if (
        !(element instanceof Element) ||
        !element.classList.contains(SCROLLBAR_CLASS)
      )
        return;

      if (!timers.has(element)) element.setAttribute("data-scrolling", "");
      clearTimeout(timers.get(element));
      timers.set(
        element,
        setTimeout(() => {
          timers.delete(element);
          element.removeAttribute("data-scrolling");
        }, SCROLLBAR_HIDE_DELAY_MS),
      );
    };

    // Scroll events do not bubble; capturing at the document sees them all.
    document.addEventListener("scroll", handleScroll, {
      capture: true,
      passive: true,
    });
    return () => {
      document.removeEventListener("scroll", handleScroll, { capture: true });
      timers.forEach((timer, element) => {
        clearTimeout(timer);
        element.removeAttribute("data-scrolling");
      });
      timers.clear();
    };
  }, []);
}
