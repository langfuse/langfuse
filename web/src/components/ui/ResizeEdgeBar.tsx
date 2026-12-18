import { cn } from "@/src/utils/tailwind";

/**
 * The bar every draggable edge shows: nothing at rest, soft on hover or
 * keyboard focus, darker while dragged. A touch screen has no hover, so it
 * shows the soft bar at rest. It fills a `group/resize` handle that carries
 * `aria-orientation`.
 *
 * `ResizableHandle` renders it and the panel library reports the state. An edge
 * with its own pointer code passes `isResizing`.
 */
export function ResizeEdgeBar({ isResizing }: { isResizing?: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "h-full w-1 shrink-0 transition-colors group-aria-[orientation=horizontal]/resize:h-1 group-aria-[orientation=horizontal]/resize:w-full",
        isResizing === true
          ? "bg-muted-foreground/50"
          : "group-focus-visible/resize:bg-muted-foreground/30 pointer-coarse:bg-muted-foreground/30",
        isResizing === undefined &&
          "group-data-[separator=active]/resize:bg-muted-foreground/50 group-data-[separator=hover]/resize:bg-muted-foreground/30",
        isResizing === false && "group-hover/resize:bg-muted-foreground/30",
      )}
    />
  );
}
