import { type ReactNode } from "react";
import {
  APP_SHELL_CHROME_ROW_CLASS,
  APP_SHELL_CHROME_ROW_TEST_ID,
} from "@/src/components/layouts/app-shell-chrome";
import {
  useSidebarScrollportRef,
  useSidebarSurface,
} from "@/src/features/app-shell/contexts/SidebarSurfaceProvider";
import { cn } from "@/src/utils/tailwind";

function SidebarPanelRoot({ children }: { children: ReactNode }) {
  return (
    <div className="@container flex h-full min-h-0 w-full flex-col overflow-hidden">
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

/** Scrolls vertically only: collapsed navigation rows run 1px under the rail's border, which must not add a horizontal scrollbar. */
function SidebarPanelBody({ children }: { children: ReactNode }) {
  const isCollapsed = useSidebarSurface() === "collapsed";
  const scrollportRef = useSidebarScrollportRef();

  return (
    <div
      ref={scrollportRef}
      className={cn(
        "scroll-fade-y flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto pb-2",
        // The icon rail draws no scrollbar, so it has none to widen for.
        isCollapsed && "[scrollbar-width:none]",
      )}
    >
      {/* Content is as wide as the panel, not the scrollport: the scrollbar
          sits in the rows' right padding instead of narrowing them. The clip
          keeps that extra width from scrolling sideways. */}
      <div className="flex shrink-0 grow flex-col overflow-x-clip">
        <div className="flex w-[100cqi] grow flex-col">{children}</div>
      </div>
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
