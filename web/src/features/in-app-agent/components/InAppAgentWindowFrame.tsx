import type { PropsWithChildren, Ref } from "react";

import type { InAppAgentLayoutMode } from "@/src/features/in-app-agent/lib/useInAppAgentLayoutMode";
import { cn } from "@/src/utils/tailwind";

/**
 * Frames the assistant window inline with the page content: a fixed-width
 * column at its right edge, or the whole content area.
 */
export function InAppAgentWindowFrame({
  layoutMode,
  ref,
  children,
}: PropsWithChildren<{
  layoutMode: InAppAgentLayoutMode;
  ref?: Ref<HTMLElement>;
}>) {
  return (
    <aside
      ref={ref}
      // Using the assistant never dismisses a panel that closes on outside
      // interaction, such as the table peek.
      data-ignore-outside-interaction
      className={cn(
        "bg-background flex min-h-0 flex-col",
        layoutMode === "full"
          ? "min-w-0 flex-1"
          : "border-section w-100 shrink-0 border-l",
      )}
    >
      {children}
    </aside>
  );
}
