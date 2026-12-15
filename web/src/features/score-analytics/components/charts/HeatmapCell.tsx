/* eslint-disable @repo/component-file-structure -- Legacy UI usage retained during migration to design-system components. */
import { type HeatmapCell } from "@/src/features/score-analytics/lib/heatmap-utils";
import { getContrastColor } from "@/src/features/score-analytics/lib/color-scales";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { cn } from "@/src/utils/tailwind";
import { useState } from "react";

interface HeatmapCellProps {
  cell?: HeatmapCell;
  color?: string; // Color for the cell (computed by parent)
  renderTooltip?: (cell: HeatmapCell) => React.ReactNode;
}

interface CellWithDataProps {
  cell: HeatmapCell;
  color?: string;
  renderTooltip?: (cell: HeatmapCell) => React.ReactNode;
}

/**
 * Empty cell component (no data)
 */
function EmptyCell() {
  return (
    <div
      className={cn(
        "h-full w-full rounded-sm border transition-all duration-150",
        "hover:brightness-95",
      )}
      style={{
        backgroundColor: "hsl(var(--background))",
        borderColor: "hsl(var(--border) / 0.5)",
      }}
      aria-hidden="true"
    />
  );
}

/**
 * Cell with data component
 */
function CellWithData({ cell, color, renderTooltip }: CellWithDataProps) {
  const [isHovered, setIsHovered] = useState(false);

  // Determine if cell is empty (value = 0)
  const isEmpty = cell.value === 0;

  // Use color from parent, fallback to transparent for empty cells
  const cellColor = color || "transparent";
  const textColor = isEmpty
    ? "hsl(var(--muted-foreground))"
    : getContrastColor(cellColor);

  const sharedClassName = cn(
    "h-full w-full rounded-sm border-[0.5px]",
    "flex items-center justify-center",
    "text-xs font-bold",
    "transition-all duration-150",
    "whitespace-pre-line text-center leading-tight",
    "cursor-default",
    // Apply CSS filters based on hover state and whether cell is empty
    isEmpty && isHovered && "brightness-95",
    !isEmpty && isHovered && "brightness-75 saturate-[3]",
  );

  const sharedStyle = {
    backgroundColor: isEmpty ? "hsl(var(--background))" : cellColor,
    borderColor: isEmpty
      ? "hsl(var(--border) / 0.34)" // Transparent border for empty cells
      : cellColor, // Border matches fill for filled cells
    color: textColor === "white" ? "white" : "black",
  };

  const handleMouseEnter = () => {
    setIsHovered(true);
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
  };

  const renderCell = (
    getTriggerProps?: Parameters<
      React.ComponentProps<typeof CustomTooltip>["children"]
    >[0]["getTriggerProps"],
  ) => {
    const handlers = {
      onMouseEnter: handleMouseEnter,
      onMouseLeave: handleMouseLeave,
    };
    const triggerProps = getTriggerProps?.(handlers) ?? handlers;
    return (
      <div
        className={sharedClassName}
        style={sharedStyle}
        {...triggerProps}
        aria-label={cell.displayValue || `Value: ${cell.value}`}
      />
    );
  };

  // Only wrap with tooltip if renderTooltip is provided
  if (renderTooltip) {
    return (
      <CustomTooltip
        delay={0}
        content={<div className="ph-no-capture">{renderTooltip(cell)}</div>}
      >
        {({ getTriggerProps }) => renderCell(getTriggerProps)}
      </CustomTooltip>
    );
  }

  return renderCell();
}

/**
 * Public routing component that determines which cell type to render
 */
export function HeatmapCellComponent({
  cell,
  color,
  renderTooltip,
}: HeatmapCellProps) {
  // Route to appropriate component based on whether cell has data
  if (!cell) {
    return <EmptyCell />;
  }

  return (
    <CellWithData cell={cell} color={color} renderTooltip={renderTooltip} />
  );
}
