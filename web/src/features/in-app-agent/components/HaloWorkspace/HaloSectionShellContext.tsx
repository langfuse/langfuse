"use client";

import { createContext, useContext } from "react";

type HaloSectionShellContextValue = {
  hasSidebar: boolean;
  openMobileNav: () => void;
  topBarSlot: HTMLElement | null;
};

export const HaloSectionShellContext =
  createContext<HaloSectionShellContextValue | null>(null);

export function useHaloSectionShell() {
  return useContext(HaloSectionShellContext);
}
