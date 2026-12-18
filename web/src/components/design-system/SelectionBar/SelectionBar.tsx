import {
  SelectionBar as SelectionBarView,
  type SelectionBarProps as SelectionBarViewProps,
} from "@/src/components/design-system/SelectionBar/SelectionBar.pure";
import { usePageArea } from "@/src/context/PageAreaContext/PageAreaContext";

export type { SelectionBarAction } from "@/src/components/design-system/SelectionBar/SelectionBar.pure";

export type SelectionBarProps = Omit<SelectionBarViewProps, "isHidden">;

/** Bulk-selection bar. Renders where it is mounted. */
export function SelectionBar(props: SelectionBarProps) {
  const pageArea = usePageArea();
  return <SelectionBarView {...props} isHidden={pageArea.isHidden} />;
}
