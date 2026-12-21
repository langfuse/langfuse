import { Trash2, Users } from "@langfuse/icons";

import type { SelectionBarProps } from "@/src/components/design-system/SelectionBar/SelectionBar";
import {
  resolveSelectionBarState,
  type CrossPageSelection,
} from "@/src/components/table/data-table-multi-select-actions/resolveSelectionBarState";

export type GatewayTargetsSelectionBarProps = {
  selection: CrossPageSelection;
  isBusy: boolean;
  onClear: () => void;
  onSetAppliesTo: () => void;
  onDelete: () => void;
};

/** Bulk action bar shared by gateway tables that support "Set applies to" and delete. */
export function gatewayTargetsSelectionBarProps({
  selection,
  isBusy,
  onClear,
  onSetAppliesTo,
  onDelete,
}: GatewayTargetsSelectionBarProps): SelectionBarProps | null {
  const resolved = resolveSelectionBarState(selection);
  if (!resolved) return null;
  return {
    ...resolved,
    onClear,
    actions: [
      {
        id: "setAppliesTo",
        label: "Set applies to",
        icon: Users,
        isDisabled: isBusy,
        disabledReason: null,
        onClick: onSetAppliesTo,
      },
      {
        id: "delete",
        label: "Delete",
        icon: Trash2,
        tone: "destructive",
        isDisabled: isBusy,
        disabledReason: null,
        onClick: onDelete,
      },
    ],
  };
}
