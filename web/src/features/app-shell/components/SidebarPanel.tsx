import { type ReactNode, useEffect, useState } from "react";
import {
  APP_SHELL_CHROME_ROW_CLASS,
  APP_SHELL_CHROME_ROW_TEST_ID,
} from "@/src/components/layouts/app-shell-chrome";
import { useSidebarSurface } from "@/src/features/app-shell/contexts/SidebarSurfaceProvider";
import { useDebounce } from "@/src/hooks/useDebounce";
import { cn } from "@/src/utils/tailwind";

function SidebarPanelRoot({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden">
      {children}
    </div>
  );
}

/** Same height and divider as the page header's first row, so the two line up when docked. */
function SidebarPanelHeader({ children }: { children: ReactNode }) {
  return (
    <div
      data-testid={APP_SHELL_CHROME_ROW_TEST_ID}
      className={cn(
        APP_SHELL_CHROME_ROW_CLASS,
        "min-w-0 shrink-0 overflow-hidden px-2",
      )}
    >
      {children}
    </div>
  );
}

function SidebarPanelSection({ children }: { children: ReactNode }) {
  return <div className="shrink-0 px-2 pt-2">{children}</div>;
}

const SCROLLBAR_HIDE_DELAY_MS = 600;

function SidebarPanelBody({ children }: { children: ReactNode }) {
  const isCollapsed = useSidebarSurface() === "collapsed";
  const [isScrolling, setIsScrolling] = useState(false);
  const stopScrolling = useDebounce(
    () => setIsScrolling(false),
    SCROLLBAR_HIDE_DELAY_MS,
    false,
  );
  useEffect(() => stopScrolling.cancel, [stopScrolling]);

  return (
    <div
      data-scrollbar-idle={isScrolling ? undefined : ""}
      onScroll={() => {
        setIsScrolling(true);
        stopScrolling();
      }}
      className={cn(
        "scroll-fade-y flex min-h-0 flex-1 flex-col overflow-y-auto pb-2",
        // The icon rail has no width to give a scrollbar.
        !isCollapsed && "scrollbar-visible",
      )}
    >
      {children}
    </div>
  );
}

function SidebarPanelSpacer() {
  return <div className="flex-1" aria-hidden="true" />;
}

function SidebarPanelFooter({ children }: { children: ReactNode }) {
  return <div className="shrink-0 p-2">{children}</div>;
}

/** Layout slots of the sidebar panel; the same panel renders expanded, in the icon rail, and in the mobile menu. */
export const SidebarPanel = Object.assign(SidebarPanelRoot, {
  Header: SidebarPanelHeader,
  Section: SidebarPanelSection,
  Body: SidebarPanelBody,
  Spacer: SidebarPanelSpacer,
  Footer: SidebarPanelFooter,
});
