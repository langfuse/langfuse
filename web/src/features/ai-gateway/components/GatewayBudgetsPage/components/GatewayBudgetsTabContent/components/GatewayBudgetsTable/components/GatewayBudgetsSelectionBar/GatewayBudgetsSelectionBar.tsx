import { Pencil, Trash2 } from "@langfuse/icons";

import type { SelectionBarProps } from "@/src/components/design-system/SelectionBar/SelectionBar";
import {
  resolveSelectionBarState,
  type CrossPageSelection,
} from "@/src/components/table/data-table-multi-select-actions/resolveSelectionBarState";

type GatewayBudgetsSelectionBarProps = {
  selection: CrossPageSelection;
  isSaving: boolean;
  /** Set when the selection includes a row the caller can't edit. */
  editDisabledReason: string | null;
  /** Set when the selection includes a budget the caller can't remove. */
  removeDisabledReason: string | null;
  removeLabel: string;
  onClear: () => void;
  onEdit: () => void;
  onRemove: () => void;
};

export function gatewayBudgetsSelectionBarProps({
  selection,
  isSaving,
  editDisabledReason,
  removeDisabledReason,
  removeLabel,
  onClear,
  onEdit,
  onRemove,
}: GatewayBudgetsSelectionBarProps): SelectionBarProps | null {
  const resolved = resolveSelectionBarState(selection);
  if (!resolved) return null;
  return {
    ...resolved,
    onClear,
    actions: [
      {
        id: "edit",
        label: "Edit budget",
        icon: Pencil,
        isDisabled: isSaving || editDisabledReason !== null,
        disabledReason: editDisabledReason,
        onClick: onEdit,
      },
      {
        id: "remove",
        label: removeLabel,
        icon: Trash2,
        tone: "destructive",
        isDisabled: isSaving || removeDisabledReason !== null,
        disabledReason: removeDisabledReason,
        onClick: onRemove,
      },
    ],
  };
}
