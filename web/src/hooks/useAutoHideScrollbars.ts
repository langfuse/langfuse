import { useEffect } from "react";

const SCROLLING_ATTRIBUTE = "data-scrolling";
/** @internal */
export const SCROLLBAR_HIDE_DELAY_MS = 600;
const SCROLLBAR_FADE_MS = 300;

// The viewport scrollbar takes its style from <body> in Chromium and Safari,
// and from <html> in Firefox.
function scrollersOf(target: EventTarget | null): Element[] {
  if (target instanceof Document) return [target.documentElement, target.body];
  return target instanceof Element ? [target] : [];
}

/**
 * Marks an element with `data-scrolling` while it scrolls and for a moment
 * after, then fades its scrollbar thumb out. The global scrollbar styles paint
 * the thumb only while the attribute is set.
 */
export function useAutoHideScrollbars() {
  useEffect(() => {
    // Per element, cancels its pending hide: the hold timer or the fade.
    const pending = new Map<Element, () => void>();

    const show = (element: Element) => {
      pending.get(element)?.();
      if (!element.hasAttribute(SCROLLING_ATTRIBUTE))
        element.setAttribute(SCROLLING_ATTRIBUTE, "");

      const hide = () => {
        pending.delete(element);
        element.removeAttribute(SCROLLING_ATTRIBUTE);
      };
      const timer = setTimeout(() => {
        // jsdom has no Web Animations.
        if (typeof element.animate !== "function") return hide();
        const fade = element.animate(
          { "--scrollbar-thumb-alpha": 0 },
          { duration: SCROLLBAR_FADE_MS, easing: "ease-out", fill: "forwards" },
        );
        fade.onfinish = () => {
          hide();
          fade.cancel();
        };
        pending.set(element, () => fade.cancel());
      }, SCROLLBAR_HIDE_DELAY_MS);
      pending.set(element, () => clearTimeout(timer));
    };

    const handleScroll = (event: Event) =>
      scrollersOf(event.target).forEach(show);

    // Scroll events do not bubble; capturing at the document sees them all.
    document.addEventListener("scroll", handleScroll, {
      capture: true,
      passive: true,
    });
    return () => {
      document.removeEventListener("scroll", handleScroll, { capture: true });
      pending.forEach((cancel, element) => {
        cancel();
        element.removeAttribute(SCROLLING_ATTRIBUTE);
      });
      pending.clear();
    };
  }, []);
}
