"use client";

import { useMemo, useState, type ReactNode } from "react";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/src/components/ui/sheet";
import { HaloSectionShellContext } from "./HaloSectionShellContext";

type HaloSectionShellProps = {
  hasSidebar?: boolean;
  renderSidebar: (params: { onNavigate: () => void }) => ReactNode;
  children: ReactNode;
};

export function HaloSectionShell({
  hasSidebar = true,
  renderSidebar,
  children,
}: HaloSectionShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [topBarSlot, setTopBarSlot] = useState<HTMLDivElement | null>(null);

  const shellContext = useMemo(
    () => ({
      hasSidebar,
      openMobileNav: () => {
        setMobileNavOpen(true);
      },
      topBarSlot,
    }),
    [hasSidebar, topBarSlot],
  );

  return (
    <HaloSectionShellContext.Provider value={shellContext}>
      <div className="flex h-full min-h-0 w-full flex-col overflow-hidden">
        <div
          ref={setTopBarSlot}
          className="bg-background hidden shrink-0 md:block"
        />

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {hasSidebar ? (
            <aside className="hidden w-60 shrink-0 border-r md:flex md:min-h-0 md:flex-col">
              {renderSidebar({ onNavigate: () => undefined })}
            </aside>
          ) : null}

          <div className="relative h-full min-h-0 min-w-0 flex-1 overflow-auto overscroll-y-none">
            {children}
          </div>
        </div>
      </div>

      {hasSidebar ? (
        <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
          <SheetContent
            side="left"
            className="bg-sidebar flex w-72 flex-col gap-0 p-0"
          >
            <SheetHeader className="sr-only">
              <SheetTitle>Halo navigation</SheetTitle>
              <SheetDescription>
                Browse recent chats, reports, and Halo automations.
              </SheetDescription>
            </SheetHeader>
            <div className="min-h-0 flex-1 pt-8">
              {renderSidebar({
                onNavigate: () => {
                  setMobileNavOpen(false);
                },
              })}
            </div>
          </SheetContent>
        </Sheet>
      ) : null}
    </HaloSectionShellContext.Provider>
  );
}
