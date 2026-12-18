/* eslint-disable @repo/no-style-props, @repo/component-file-structure */
"use client";

import { cva, type VariantProps } from "class-variance-authority";
import * as ResizablePrimitive from "react-resizable-panels";

import { cn } from "@/src/utils/tailwind";

function ResizablePanelGroup({
  className,
  orientation,
  ...props
}: ResizablePrimitive.GroupProps) {
  return (
    <ResizablePrimitive.Group
      data-slot="resizable-panel-group"
      className={cn(
        "flex h-full w-full aria-[orientation=vertical]:flex-col",
        className,
      )}
      orientation={orientation}
      {...props}
    />
  );
}

/** `isolate` keeps z-indexes inside a panel (sticky table headers) below the handle. */
function ResizablePanel({
  className,
  ...props
}: ResizablePrimitive.PanelProps) {
  return (
    <ResizablePrimitive.Panel
      data-slot="resizable-panel"
      className={cn("isolate", className)}
      {...props}
    />
  );
}

const resizableHandleVariants = cva(
  "group/resize ring-offset-background focus-visible:ring-ring relative z-1 flex w-px items-center justify-center after:absolute after:inset-y-0 after:left-1/2 after:w-1 after:-translate-x-1/2 focus-visible:ring-1 focus-visible:outline-hidden aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:after:left-0 aria-[orientation=horizontal]:after:h-1 aria-[orientation=horizontal]:after:w-full aria-[orientation=horizontal]:after:translate-x-0 aria-[orientation=horizontal]:after:-translate-y-1/2",
  {
    variants: {
      variant: {
        /** The handle draws the divider line between the panels. */
        line: "bg-border",
        /** Invisible handle for panels that draw their own borders. */
        gap: "bg-transparent",
      },
    },
    defaultVariants: { variant: "line" },
  },
);

/**
 * The bar every draggable edge shows: nothing at rest, soft on hover or
 * keyboard focus, darker while dragged. It fills a `group/resize` handle that
 * carries `aria-orientation`.
 *
 * `ResizableHandle` renders it and the panel library reports the state. An edge
 * with its own pointer code passes `isResizing`.
 */
function ResizeEdgeBar({ isResizing }: { isResizing?: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "h-full w-1 shrink-0 transition-colors group-aria-[orientation=horizontal]/resize:h-1 group-aria-[orientation=horizontal]/resize:w-full",
        isResizing === undefined &&
          "group-data-[separator=active]/resize:bg-muted-foreground/50 group-data-[separator=hover]/resize:bg-muted-foreground/30",
        isResizing === true && "bg-muted-foreground/50",
        isResizing === false &&
          "group-hover/resize:bg-muted-foreground/30 group-focus-visible/resize:bg-muted-foreground/30",
      )}
    />
  );
}

/** The divider between two panels. Hovering or dragging it shows `ResizeEdgeBar`. */
function ResizableHandle({
  variant,
  className,
  ...props
}: ResizablePrimitive.SeparatorProps &
  VariantProps<typeof resizableHandleVariants>) {
  return (
    <ResizablePrimitive.Separator
      data-slot="resizable-handle"
      className={cn(resizableHandleVariants({ variant }), className)}
      {...props}
    >
      <ResizeEdgeBar />
    </ResizablePrimitive.Separator>
  );
}

const usePanelRef = ResizablePrimitive.usePanelRef;
const NOOP_LAYOUT_STORAGE = { getItem: () => null, setItem: () => {} };

function useDefaultLayout({
  storage,
  ...options
}: Pick<
  Parameters<typeof ResizablePrimitive.useDefaultLayout>[0],
  "debounceSaveMs" | "panelIds"
> & {
  id: string;
  storage: "local" | "session" | false;
}) {
  const browserStorage = (() => {
    if (!storage || typeof window === "undefined") return NOOP_LAYOUT_STORAGE;
    return storage === "local" ? localStorage : sessionStorage;
  })();
  return ResizablePrimitive.useDefaultLayout({
    ...options,
    storage: browserStorage,
  });
}

export {
  ResizableHandle,
  ResizeEdgeBar,
  ResizablePanel,
  ResizablePanelGroup,
  usePanelRef,
  useDefaultLayout,
};
