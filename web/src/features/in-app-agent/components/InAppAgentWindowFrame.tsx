import type { PropsWithChildren } from "react";

import type { InAppAgentLayoutMode } from "@/src/features/in-app-agent/lib/useInAppAgentLayoutMode";
import { cn } from "@/src/utils/tailwind";

/**
 * Frames the assistant window inline with the page content: filling the
 * resizable panel at the page's right edge, or the whole content area.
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
        "bg-background flex min-h-0 min-w-0 flex-col",
        layoutMode === "full" ? "flex-1" : "h-full w-full",
      )}
    >
      {children}
    </aside>
  );
}
