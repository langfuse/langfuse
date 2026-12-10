import * as React from "react";

import { PopoverLayerProvider } from "./PopoverLayerProvider.pure";

/** ScopedPopoverLayer keeps its children's popovers in a container rendered right after them, inside the same subtree. */
export function ScopedPopoverLayer({
  children,
}: {
  children: React.ReactNode;
}) {
  const [container, setContainer] = React.useState<HTMLDivElement | null>(null);

  return (
    <>
      <PopoverLayerProvider container={container}>
        {children}
      </PopoverLayerProvider>
      <div ref={setContainer} className="contents" />
    </>
  );
}
