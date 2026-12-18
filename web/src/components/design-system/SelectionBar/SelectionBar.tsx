import { Layer } from "@/src/components/design-system/Layer/Layer.pure";
import {
  SelectionBar as SelectionBarPill,
  type SelectionBarProps as SelectionBarPillProps,
} from "@/src/components/design-system/SelectionBar/SelectionBar.pure";
import { usePageArea } from "@/src/context/PageAreaContext/PageAreaContext";

export type { SelectionBarAction } from "@/src/components/design-system/SelectionBar/SelectionBar.pure";

export type SelectionBarProps = Omit<SelectionBarPillProps, "isHidden">;

/** Floating bulk-selection pill. Portals into the panel layer and hides with its page. */
export function SelectionBar(props: SelectionBarProps) {
  const pageArea = usePageArea();
  const isHidden = pageArea.isHidden;

  return (
    <Layer name="panel">
      <SelectionBarPill {...props} isHidden={isHidden} />
    </Layer>
  );
}
