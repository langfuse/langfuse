/* eslint-disable @repo/component-file-structure */
import * as React from "react";

import { LAYER_ORDER, type LayerName } from "./layers";
import { LayerContext } from "./useLayerContainer.pure";

/** Keeps nested overlays within the accessibility subtree of their parent. */
export function LayerContainerProvider({
  name,
  container,
  children,
}: {
  name: LayerName;
  container: HTMLElement | null;
  children: React.ReactNode;
}) {
  const inheritedLayers = React.useContext(LayerContext);
  const layers = new Map(inheritedLayers);
  layers.set(name, container);
  return (
    <LayerContext.Provider value={layers}>{children}</LayerContext.Provider>
  );
}

function ensureLayerContainers(): Map<LayerName, HTMLElement> {
  let root = document.querySelector<HTMLElement>("[data-overlay-root]");
  if (!root) {
    root = document.createElement("div");
    root.setAttribute("data-overlay-root", "");
    document.body.appendChild(root);
  }

  const layerContainers = new Map<LayerName, HTMLElement>();
  for (const name of LAYER_ORDER) {
    let layer = root.querySelector<HTMLElement>(
      `:scope > [data-layer="${CSS.escape(name)}"]`,
    );
    if (!layer) {
      layer = document.createElement("div");
      layer.setAttribute("data-layer", name);
      root.appendChild(layer);
    }
    layerContainers.set(name, layer);
  }
  return layerContainers;
}

let overlayRootRetainCount = 0;

function retainOverlayRoot() {
  overlayRootRetainCount += 1;
}

function releaseOverlayRoot() {
  overlayRootRetainCount = Math.max(0, overlayRootRetainCount - 1);
  if (overlayRootRetainCount > 0) {
    return;
  }
  document.querySelector("[data-overlay-root]")?.remove();
}

export function LayerProvider({ children }: { children: React.ReactNode }) {
  const retained = React.useRef(false);
  // Resolve on the first client render. Creating the nodes in an effect leaves
  // `useLayerContainer` as null for one paint, so Radix/Vaul portals hop
  // through `document.body` and `hideOthers` logs `aria-hidden … not contained
  // inside body`.
  const [layers, setLayers] = React.useState<Map<
    LayerName,
    HTMLElement
  > | null>(() => {
    if (typeof document === "undefined") {
      return null;
    }
    return ensureLayerContainers();
  });

  // After SSR hydration the initializer does not re-run, so `layers` stays the
  // server snapshot (`null`). Adjust during render so the next pass already
  // has live nodes — an effect would be one paint too late for an open overlay.
  // Retain during render so a replacement provider keeps the root attached
  // before the previous provider's layout cleanup runs.
  if (typeof document !== "undefined") {
    if (!retained.current) {
      retained.current = true;
      retainOverlayRoot();
    }
    if (
      layers == null ||
      [...layers.values()].some((layer) => !layer.isConnected)
    ) {
      setLayers(ensureLayerContainers());
    }
  }

  React.useLayoutEffect(() => {
    return () => {
      if (!retained.current) {
        return;
      }
      retained.current = false;
      releaseOverlayRoot();
    };
  }, []);

  return (
    <LayerContext.Provider value={layers}>{children}</LayerContext.Provider>
  );
}
