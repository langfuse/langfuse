import { useEffect, useLayoutEffect, useRef, useState } from "react";

const INITIAL_SCROLL_PLACEMENT_TIMEOUT_MS = 4_000;

export type InitialScrollPlacement = "show" | "wait" | "hide";

/**
 * Keeps a virtualized list hidden until an imperative scroll has put the
 * opened row in view. `attempt` reads the scroll element and the virtualizer;
 * those stay outside React, so the retry runs from layout.
 */
export function useInitialScrollPlacement({
  targetId,
  revision,
  attempt,
  timeoutMs = INITIAL_SCROLL_PLACEMENT_TIMEOUT_MS,
}: {
  targetId: string | undefined;
  revision: unknown;
  attempt: (timedOut: boolean, placed: boolean) => InitialScrollPlacement;
  timeoutMs?: number;
}): { isPlaced: boolean; reveal: () => void } {
  const [shownFor, setShownFor] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const attemptRef = useRef(attempt);
  attemptRef.current = attempt;
  const hidAfterTimeoutRef = useRef(false);
  const isPlaced = !targetId || shownFor === targetId;

  useEffect(() => {
    hidAfterTimeoutRef.current = false;
    setTimedOut(false);
    if (!targetId) return;
    const timeout = window.setTimeout(() => setTimedOut(true), timeoutMs);
    return () => window.clearTimeout(timeout);
  }, [targetId, timeoutMs]);

  useLayoutEffect(() => {
    if (!targetId) return;
    const result = attemptRef.current(timedOut, shownFor === targetId);
    if (result === "hide") {
      if (timedOut) hidAfterTimeoutRef.current = true;
      setShownFor(null);
      return;
    }
    if (
      result === "show" ||
      (result === "wait" && timedOut && !hidAfterTimeoutRef.current)
    ) {
      setShownFor(targetId);
    }
  }, [revision, shownFor, targetId, timedOut]);

  const reveal = () => {
    if (targetId) setShownFor(targetId);
  };

  return { isPlaced, reveal };
}
