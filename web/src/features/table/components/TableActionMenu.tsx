import { isValidElement, useEffect, useState, type ReactElement } from "react";
import { Trash, Plus, type IconComponent } from "@langfuse/icons";
import {
  type TableAction,
  type CustomDialogTableAction,
} from "@/src/features/table/types";
import { BatchActionType, type BatchExportTableName } from "@langfuse/shared";
import {
  type SelectionBarAction,
  type SelectionBarProps,
} from "@/src/components/design-system/SelectionBar/SelectionBar";
import {
  resolveSelectionBarState,
  type CrossPageSelection,
} from "@/src/components/table/data-table-multi-select-actions/resolveSelectionBarState";

type TableActionMenuInput = {
  projectId: string;
  actions: TableAction[];
  tableName: BatchExportTableName;
  onClearSelection: () => void;
  onCustomAction?: (actionType: CustomDialogTableAction["id"]) => void;
} & (
  | { selectionScope: "page"; selectedCount: number }
  | { selectionScope: "crossPage"; selection: CrossPageSelection }
);

export type TableActionMenuDialogProps = {
  projectId: string;
  tableName: BatchExportTableName;
  action: TableAction;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
};

function actionIcon(action: TableAction): IconComponent {
  const icon: ReactElement | undefined = action.icon;
  if (icon && isValidElement(icon) && typeof icon.type === "function") {
    return icon.type as IconComponent;
  }
  if (action.type === "create") return Plus;
  return Trash;
}

function barSelection(
  props: TableActionMenuInput,
): Pick<SelectionBarProps, "selection"> | null {
  if (props.selectionScope === "page") {
    if (props.selectedCount === 0) return null;
    return {
      selection: { status: "partial", selectedCount: props.selectedCount },
    };
  }
  return resolveSelectionBarState(props.selection);
}

/** Selection-bar props plus the dialog that stays mounted when the bar is hidden. */
export function useTableActionMenu(props: TableActionMenuInput): {
  selectionBar: SelectionBarProps | null;
  dialogProps: TableActionMenuDialogProps | null;
} {
  const { projectId, actions, tableName, onClearSelection, onCustomAction } =
    props;
  const [selectedActionId, setSelectedActionId] = useState<
    TableAction["id"] | null
  >(null);
  const [isDialogOpen, setDialogOpen] = useState(false);

  const selectedAction =
    selectedActionId !== null
      ? actions.find((action) => action.id === selectedActionId)
      : undefined;

  const handleActionSelect = (action: TableAction) => {
    if ("customDialog" in action && action.customDialog) {
      onCustomAction?.(action.id);
      return;
    }
    setSelectedActionId(action.id);
    setDialogOpen(true);
  };

  const handleClose = () => {
    setDialogOpen(false);
  };

  useEffect(() => {
    if (selectedActionId !== null && selectedAction === undefined) {
      setSelectedActionId(null);
      setDialogOpen(false);
    }
  }, [selectedActionId, selectedAction]);

  const resolved = barSelection(props);
  const barActions: SelectionBarAction[] = actions.map((action) => ({
    id: action.id,
    label: action.label,
    icon: actionIcon(action),
    isDisabled: Boolean(action.disabled),
    disabledReason: action.disabledReason ?? null,
    tone: action.type === BatchActionType.Delete ? "destructive" : "neutral",
    onClick: () => handleActionSelect(action),
  }));

  return {
    selectionBar: resolved
      ? { ...resolved, actions: barActions, onClear: onClearSelection }
      : null,
    dialogProps: selectedAction
      ? {
          projectId,
          tableName,
          action: selectedAction,
          isOpen: isDialogOpen,
          onClose: handleClose,
          onSuccess: onClearSelection,
        }
      : null,
  };
}
