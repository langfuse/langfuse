import { getHeatmapCellColor } from "@/src/features/score-analytics/lib/color-scales";
import { cn } from "@/src/utils/tailwind";
import { useState } from "react";
import chroma from "chroma-js";

export interface HeatmapLegendProps {
  min: number;
  max: number;
}

/**
 * Check if a color is light/white (similar to empty cells)
 * @param color - Hex color string
 * @returns true if color is light (lightness > 85%)
 */
function isLightColor(color: string): boolean {
  try {
    const lightness = chroma(color).get("hsl.l");
    return lightness > 0.85; // 85% threshold
  } catch {
    return false;
  }
}

export function HeatmapLegend({ min, max }: HeatmapLegendProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  // Generate colors using the same function as the heatmap cells
  const steps = 5;
  const colors = Array.from({ length: steps }, (_, i) => {
    const value = min + ((max - min) * i) / (steps - 1);
    return getHeatmapCellColor(1, value, min, max);
  });

  return (
    <div className="flex items-center gap-2">
      <span className="text-muted-foreground text-xs">{min}</span>
      <div className="flex items-center gap-0.5">
        {colors.map((color, idx) => {
          const isHovered = hoveredIdx === idx;
          const isLight = isLightColor(color);
          return (
            <div
              key={idx}
              className={cn(
                "border-border/30 h-3.5 w-3.5 rounded-sm border-[0.5px] transition-all duration-150",
                isHovered && isLight && "brightness-95",
                isHovered && !isLight && "brightness-75 saturate-[3]",
              )}
              style={{ backgroundColor: color }}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
            />
          );
        })}
      </div>
      <span className="text-muted-foreground text-xs">{max}</span>
    </div>
  );
}
