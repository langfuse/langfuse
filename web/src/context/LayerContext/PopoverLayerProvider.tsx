import * as React from "react";

import { PopoverLayerContext } from "./useLayerContainer.pure";

/** Keeps a modal's interactive popovers inside its accessibility subtree. */
export function PopoverLayerProvider({
  container,
  children,
}: PopoverLayerProviderProps) {
  return (
    <PopoverLayerContext.Provider value={container}>
      {children}
    </PopoverLayerContext.Provider>
  );
}

type PopoverLayerProviderProps = {
  container: HTMLElement | null;
  children: React.ReactNode;
};
