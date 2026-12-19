import { useEffect, useEffectEvent, useRef } from "react";

/**
 * Runs `onView` once per mount for each new key; `null` waits. Views are
 * PostHog's external state, so this is an effect, not a render side effect.
 */
export function useViewCapture(
  keys: string | readonly string[] | null,
  onView: (key: string) => void,
) {
  const captured = useRef(new Set<string>());
  const view = useEffectEvent(onView);
  useEffect(() => {
    const pending = typeof keys === "string" ? [keys] : (keys ?? []);
    for (const key of pending) {
      if (captured.current.has(key)) continue;
      captured.current.add(key);
      view(key);
    }
  }, [keys]);
}
