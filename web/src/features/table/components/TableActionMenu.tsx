import {
  isValidElement,
  useEffect,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { Trash, Plus, type IconComponent } from "@langfuse/icons";
import {
  type TableAction,
  type CustomDialogTableAction,
} from "@/src/features/table/types";
import { TableActionDialog } from "@/src/features/table/components/TableActionDialog";
import { BatchActionType, type BatchExportTableName } from "@langfuse/shared";
import {
  SelectionBar,
  type SelectionBarAction,
  type SelectionBarProps,
} from "@/src/components/design-system/SelectionBar/SelectionBar";
import {
  resolveSelectionBarState,
  type CrossPageSelection,
} from "@/src/components/table/data-table-multi-select-actions/resolveSelectionBarState";

type TableActionMenuProps = {
  projectId: string;
  actions: TableAction[];
  tableName: BatchExportTableName;
  onClearSelection: () => void;
  onCustomAction?: (actionType: CustomDialogTableAction["id"]) => void;
  /** Receives the bar, or null when nothing is selected. Dialogs stay mounted here. */
  children: (selectionBar: ReactNode) => ReactNode;
} & (
  | { selectionScope: "page"; selectedCount: number }
  | { selectionScope: "crossPage"; selection: CrossPageSelection }
);

function actionIcon(action: TableAction): IconComponent {
  const icon: ReactElement | undefined = action.icon;
  if (icon && isValidElement(icon) && typeof icon.type === "function") {
    return icon.type as IconComponent;
  }
  if (action.type === "create") return Plus;
  return Trash;
}

function barSelection(
  props: TableActionMenuProps,
): Pick<SelectionBarProps, "selection"> | null {
  if (props.selectionScope === "page") {
    if (props.selectedCount === 0) return null;
    return {
      selection: { status: "partial", selectedCount: props.selectedCount },
    };
  }
  return resolveSelectionBarState(props.selection);
}

export function TableActionMenu(props: TableActionMenuProps) {
  const {
    projectId,
    actions,
    tableName,
    onClearSelection,
    onCustomAction,
    children,
  } = props;
  const [selectedActionId, setSelectedActionId] = useState<
    TableAction["id"] | null
  >(null);
  const [isDialogOpen, setDialogOpen] = useState(false);

  // Derive the action from props on every render (ids are unique within one
  // menu) so the dialog shows live data — e.g. descriptions embedding lazily
  // resolved select-all counts — instead of a snapshot frozen at click time.
  // If the action disappears from `actions` while open, the dialog unmounts.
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
    setSelectedActionId(null);
    setDialogOpen(false);
  };

  // If the selected action leaves `actions` while its dialog is open, the
  // dialog unmounts without firing onClose; reset the open/selected state so
  // the dialog cannot reappear without a click if the action returns.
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

  const bar = resolved ? (
    <SelectionBar
      {...resolved}
      actions={barActions}
      onClear={onClearSelection}
    />
  ) : null;

  return (
    <>
      {children(bar)}
      {selectedAction && (
        <TableActionDialog
          isOpen={isDialogOpen}
          onClose={handleClose}
          onSuccess={onClearSelection}
          action={selectedAction}
          projectId={projectId}
          tableName={tableName}
        />
      )}
    </>
  );
}
