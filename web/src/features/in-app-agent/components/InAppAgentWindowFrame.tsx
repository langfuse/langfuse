import type { PropsWithChildren } from "react";

import type { InAppAgentLayoutMode } from "@/src/features/in-app-agent/lib/useInAppAgentLayoutMode";
import { cn } from "@/src/utils/tailwind";

/** Width of the docked window, the same as the frame's `w-100` class. */
export const IN_APP_AGENT_DOCK_WIDTH = "25rem";

/**
 * Frames the assistant window inline with the page content: a fixed-width
 * column at its right edge, or the whole content area.
 */
export function InAppAgentWindowFrame({
  layoutMode,
  children,
}: PropsWithChildren<{ layoutMode: InAppAgentLayoutMode }>) {
  return (
    <aside
      // Using the assistant never dismisses a panel that closes on outside
      // interaction, such as the table peek.
      data-ignore-outside-interaction
      className={cn(
        "bg-background flex min-h-0 flex-col",
        layoutMode === "full" ? "min-w-0 flex-1" : "w-100 shrink-0 border-l",
      )}
    >
      {children}
    </aside>
  );
}
