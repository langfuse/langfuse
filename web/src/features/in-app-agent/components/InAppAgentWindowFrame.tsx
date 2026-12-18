import type { PropsWithChildren, Ref } from "react";

import type { InAppAgentLayoutMode } from "@/src/features/in-app-agent/lib/useInAppAgentLayoutMode";
import {
  IN_APP_AGENT_DOCK_MIN_PAGE_WIDTH_PX,
  useInAppAgentDockWidth,
} from "@/src/features/in-app-agent/lib/useInAppAgentDockWidth";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { cn } from "@/src/utils/tailwind";

/** The column at the page's right edge, resized from its left edge. */
function InAppAgentDockedFrame({
  ref,
  children,
}: PropsWithChildren<{ ref?: Ref<HTMLElement> }>) {
  const capture = usePostHogClientCapture();
  const { widthPx, isResizing, resizeHandleProps } = useInAppAgentDockWidth({
    onResized: (nextWidthPx, trigger) => {
      capture("in_app_agent:dock_resized", { widthPx: nextWidthPx, trigger });
    },
  });

  return (
    <aside
      ref={ref}
      data-ignore-outside-interaction
      style={{
        width: widthPx,
        // A width kept from a wider window still leaves the page its share.
        maxWidth: `calc(100% - ${IN_APP_AGENT_DOCK_MIN_PAGE_WIDTH_PX}px)`,
      }}
      className={cn(
        "bg-background relative flex min-h-0 min-w-100 shrink-0 flex-col border-l",
        isResizing && "select-none",
      )}
    >
      {children}
      {/* Straddles the left edge so it can be grabbed from either side. */}
      <div
        {...resizeHandleProps}
        className="group/resize absolute inset-y-0 -left-1.5 z-20 flex w-3 cursor-ew-resize touch-none justify-center focus-visible:outline-hidden"
      >
        <div
          aria-hidden="true"
          className={cn(
            "h-full w-1 rounded-full transition-colors",
            "group-hover/resize:bg-muted-foreground/40 group-focus-visible/resize:bg-muted-foreground/50",
            isResizing ? "bg-muted-foreground/60" : "bg-transparent",
          )}
        />
      </div>
    </aside>
  );
}

/**
 * Frames the assistant window inline with the page content: a resizable column
 * at its right edge, or the whole content area.
 */
export function InAppAgentWindowFrame({
  layoutMode,
  ref,
  children,
}: PropsWithChildren<{
  layoutMode: InAppAgentLayoutMode;
  ref?: Ref<HTMLElement>;
}>) {
  if (layoutMode !== "full") {
    return <InAppAgentDockedFrame ref={ref}>{children}</InAppAgentDockedFrame>;
  }

  return (
    <aside
      ref={ref}
      // Using the assistant never dismisses a panel that closes on outside
      // interaction, such as the table peek.
      data-ignore-outside-interaction
      className="bg-background flex min-h-0 min-w-0 flex-1 flex-col"
    >
      {children}
    </aside>
  );
}
