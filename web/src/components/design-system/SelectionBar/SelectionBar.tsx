import { useLayoutEffect, useRef } from "react";

import {
  SelectionBar as SelectionBarView,
  type SelectionBarProps as SelectionBarViewProps,
} from "@/src/components/design-system/SelectionBar/SelectionBar.pure";
import { useSelectionBarSlotStore } from "@/src/components/design-system/SelectionBarSlotProvider/SelectionBarSlotProvider";
import { usePageArea } from "@/src/context/PageAreaContext/PageAreaContext";

export type { SelectionBarAction } from "@/src/components/design-system/SelectionBar/SelectionBar.pure";

export type SelectionBarProps = Omit<SelectionBarViewProps, "isHidden">;

/** Bulk-selection bar. Draws in the table slot when the page provides one. */
export function SelectionBar(props: SelectionBarProps) {
  const pageArea = usePageArea();
  const store = useSelectionBarSlotStore();
  const view = <SelectionBarView {...props} isHidden={pageArea.isHidden} />;
  const viewRef = useRef(view);
  viewRef.current = view;

  useLayoutEffect(() => {
    if (!store) return;
    store.set(viewRef.current);
  });

  useLayoutEffect(() => {
    if (!store) return;
    return () => store.set(null);
  }, [store]);

  if (store) return <span className="hidden" aria-hidden="true" />;
  return view;
}
