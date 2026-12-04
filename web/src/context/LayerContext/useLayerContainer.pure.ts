import { createContext, useContext, useEffect } from "react";

import type { LayerName } from "./layers";

export const LayerContext = createContext<
  Map<LayerName, HTMLElement | null> | null | undefined
>(undefined);

export const PopoverLayerContext = createContext<
  HTMLElement | null | undefined
>(undefined);

export function useLayerContainer(name: LayerName): HTMLElement | null {
  const layers = useContext(LayerContext);
  const popoverContainer = useContext(PopoverLayerContext);
  const hasPopoverOverride =
    name === "popover" && popoverContainer !== undefined;
  const isMissingProvider = layers === undefined && !hasPopoverOverride;
  useEffect(() => {
    if (isMissingProvider) {
      console.warn(
        `useLayerContainer("${name}") was called without a layer provider.`,
      );
    }
  }, [isMissingProvider, name]);

  // A scoped provider can reserve the layer before its container mounts.
  if (hasPopoverOverride) {
    return popoverContainer;
  }
  return layers?.get(name) ?? null;
}
