"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/src/utils/tailwind";
import { FloatingController } from "../FloatingController/FloatingController";

const tooltipVariants = cva(
  "bg-popover text-popover-foreground animate-in fade-in-0 zoom-in-95 rounded-md border text-sm shadow-md",
  {
    variants: {
      padding: { default: "px-3 py-1.5", uniform: "p-2", spacious: "p-3" },
      width: {
        compact: "max-w-xs",
        spacious: "max-w-96",
        responsiveFixed: "w-180 max-w-[calc(100vw-3rem)]",
        fitContent: "w-fit max-w-[calc(100vw-2rem)]",
      },
      overflow: {
        hidden: "overflow-hidden",
        scroll: "overflow-x-hidden overflow-y-auto overscroll-contain",
        scrollBoth: "overflow-auto overscroll-contain",
      },
    },
  },
);

function ControlledCustomTooltip({
  children,
  content,
  open,
  onOpenChange,
  delay = 150,
  enabled,
  hideWhenDetached,
  hoverableContent = true,
  placement = "top",
  padding = "default",
  overflow = "hidden",
  width = "compact",
}: Pick<
  React.ComponentProps<typeof FloatingController>,
  | "children"
  | "enabled"
  | "hideWhenDetached"
  | "placement"
  | "hoverableContent"
  | "open"
  | "onOpenChange"
> & {
  // eslint-disable-next-line @repo/no-node-slot-props -- overlay body supplied by the caller
  content: React.ReactElement;
  delay?: number;
  padding?: NonNullable<VariantProps<typeof tooltipVariants>["padding"]>;
  overflow?: NonNullable<VariantProps<typeof tooltipVariants>["overflow"]>;
  width?: NonNullable<VariantProps<typeof tooltipVariants>["width"]>;
}) {
  return (
    <FloatingController
      open={open}
      onOpenChange={onOpenChange}
      role="tooltip"
      enabled={enabled}
      hideWhenDetached={hideWhenDetached}
      openDelay={delay}
      closeDelay={0}
      placement={placement}
      hoverableContent={hoverableContent}
      isScrollable={overflow !== "hidden"}
      renderContent={(floatingProps) => (
        <div
          {...floatingProps}
          className={cn(
            tooltipVariants({ padding, overflow, width }),
            !hoverableContent && "pointer-events-none",
          )}
        >
          {content}
        </div>
      )}
    >
      {children}
    </FloatingController>
  );
}

export { ControlledCustomTooltip };
