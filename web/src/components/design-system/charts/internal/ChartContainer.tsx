"use client";

import { type ReactNode, useCallback, useRef, useState } from "react";

import { useResizeObserver } from "@/src/hooks/useResizeObserver";

export function ChartContainer({
  children,
}: {
  children: (size: { width: number; height: number }) => ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  // The layout size, so a scaled ancestor (a dialog while it opens) does not shrink the chart.
  const measure = useCallback(() => {
    if (!containerRef.current) return;
    const style = getComputedStyle(containerRef.current);
    setSize({
      width: Number.parseFloat(style.width) || 0,
      height: Number.parseFloat(style.height) || 0,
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
