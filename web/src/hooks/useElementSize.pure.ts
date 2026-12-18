import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type RefCallback,
} from "react";
import { useResizeObserver } from "@/src/hooks/useResizeObserver.pure";

export type ElementSize = {
  width: number;
  height: number;
};

type MeasuredRef<TElement extends HTMLElement> = RefCallback<TElement> & {
  current: TElement | null;
};

export function useElementSize<TElement extends HTMLElement>() {
  const [size, setSize] = useState<ElementSize>();
  const [element, setElement] = useState<TElement | null>(null);
  const ref = useRef<MeasuredRef<TElement> | null>(null);
  if (!ref.current) {
    const callback = ((node: TElement | null) => {
      if (callback.current === node) return;
      callback.current = node;
      setElement(node);
    }) as MeasuredRef<TElement>;
    callback.current = null;
    ref.current = callback;
  }

  const updateSize = useCallback(() => {
    const node = ref.current?.current;
    if (!node) return;

    const { width, height } = node.getBoundingClientRect();
    setSize({ width, height });
  }, []);

  // A new ref object when the node mounts makes useResizeObserver subscribe.
  // The callback ref itself stays stable, so callers can keep it in effect deps.
  const observed = useMemo(() => ({ current: element }), [element]);
  useResizeObserver(observed, updateSize);

  return [ref.current, size] as const;
}
