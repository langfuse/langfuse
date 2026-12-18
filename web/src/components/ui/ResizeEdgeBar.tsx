import { cn } from "@/src/utils/tailwind";

/**
 * The bar every draggable edge shows: nothing at rest, soft on hover or
 * keyboard focus, darker while dragged. A touch screen has no hover, so it
 * shows the soft bar at rest. It fills a `group/resize` handle that carries
 * `aria-orientation`.
 *
 * A panel-library separator reports hover and drag through `data-separator`,
 * so plain hover only counts on a handle without it. An edge that tracks its
 * own drag passes `isResizing`.
 */
export function ResizeEdgeBar({
  isResizing = false,
}: {
  isResizing?: boolean;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "h-full w-1 shrink-0 transition-colors group-aria-[orientation=horizontal]/resize:h-1 group-aria-[orientation=horizontal]/resize:w-full",
        isResizing
          ? "bg-muted-foreground/50"
          : "group-[:not([data-separator]):hover]/resize:bg-muted-foreground/30 group-focus-visible/resize:bg-muted-foreground/30 pointer-coarse:bg-muted-foreground/30 group-aria-disabled/resize:bg-transparent group-data-[separator=active]/resize:bg-muted-foreground/50 group-data-[separator=hover]/resize:bg-muted-foreground/30",
      )}
    />
  );
}
