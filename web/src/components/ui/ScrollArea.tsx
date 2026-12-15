"use client";

import * as React from "react";
import * as ScrollAreaPrimitive from "@radix-ui/react-scroll-area";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/src/utils/tailwind";

import { ScrollBar } from "./ScrollBar";

const scrollAreaLayoutClassName = cva("relative overflow-hidden", {
  variants: {
    layout: {
      default: "",
      viewportConstrained:
        "[&>[data-radix-scroll-area-viewport]]:max-h-[min(45vh,18rem)]",
      heightConstrained: "max-h-[min(45vh,18rem)]",
      // contain:paint — during handle drags the browser (notably Firefox) can
      // leave stale sticky-header paint outside a shrinking panel.
      facetPanel: "min-h-0 flex-1 [contain:paint]",
    },
  },
  defaultVariants: { layout: "default" },
});

type ScrollAreaProps = Omit<
  React.ComponentPropsWithoutRef<typeof ScrollAreaPrimitive.Root>,
  "className"
> &
  VariantProps<typeof scrollAreaLayoutClassName>;

const ScrollArea = React.forwardRef<
  React.ComponentRef<typeof ScrollAreaPrimitive.Root>,
  ScrollAreaProps
>(({ layout, children, ...props }, ref) => (
  <ScrollAreaPrimitive.Root
    ref={ref}
    className={cn(scrollAreaLayoutClassName({ layout }))}
    {...props}
  >
    <ScrollAreaPrimitive.Viewport className="h-full w-full rounded-[inherit]">
      {children}
    </ScrollAreaPrimitive.Viewport>
    <ScrollBar />
    <ScrollAreaPrimitive.Corner />
  </ScrollAreaPrimitive.Root>
));
ScrollArea.displayName = ScrollAreaPrimitive.Root.displayName;

export { ScrollArea };
