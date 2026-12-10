"use client";

import { type ReactNode, useCallback, useRef, useState } from "react";

import { useResizeObserver } from "@/src/hooks/useResizeObserver.pure";

export function ChartContainer({
  children,
}: {
  children: (size: { width: number; height: number }) => ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  // The layout size, so a scaled ancestor (a dialog while it opens) does not shrink the chart.
  // The on-screen box stands in where no layout size is reported.
  const measure = useCallback(() => {
    const element = containerRef.current;
    if (!element) return;
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    const layoutSize = (value: string, fallback: number) => {
      const size = Number.parseFloat(value);
      return Number.isFinite(size) ? size : fallback;
    };
    setSize({
      width: layoutSize(style.width, box.width),
      height: layoutSize(style.height, box.height),
    });
  }, []);
  useResizeObserver(containerRef, measure);

  return (
    <div
      ref={containerRef}
      className="relative h-full min-h-0 w-full min-w-0 text-xs"
    >
      {children({ width, height })}
    </div>
  );
}
