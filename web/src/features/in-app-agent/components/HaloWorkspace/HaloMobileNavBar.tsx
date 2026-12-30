"use client";

import { PanelLeft } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";

type HaloMobileNavBarProps = {
  onOpen: () => void;
};

export function HaloMobileNavBar({ onOpen }: HaloMobileNavBarProps) {
  return (
    <div className="bg-background flex shrink-0 items-center border-b px-3 py-1.5 md:hidden">
      <Button
        variant="ghost"
        size="sm"
        icon={PanelLeft}
        text="Chats & reports"
        onClick={onOpen}
      />
    </div>
  );
}
