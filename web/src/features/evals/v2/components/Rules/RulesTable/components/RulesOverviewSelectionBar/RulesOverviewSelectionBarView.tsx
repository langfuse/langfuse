import type { ReactNode } from "react";
import { Pause, Play, Trash2 } from "@langfuse/icons";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { SelectionBar } from "@/src/components/design-system/SelectionBar/SelectionBar";
import {
  resolveSelectionBarState,
  type CrossPageSelection,
} from "@/src/components/table/data-table-multi-select-actions/resolveSelectionBarState";

export function RulesOverviewSelectionBarView({
  selectedCount,
  selection,
  hasWriteAccess,
  statusChangePending,
  deletePending,
  onClear,
  onEnable,
  onDisable,
  onConfirmDelete,
  children,
}: {
  selectedCount: number;
  selection: CrossPageSelection;
  hasWriteAccess: boolean;
  statusChangePending: boolean;
  deletePending: boolean;
  onClear: () => void;
  onEnable: () => void;
  onDisable: () => void;
  onConfirmDelete: () => Promise<unknown>;
  children: (selectionBar: ReactNode) => ReactNode;
}) {
  const resolved = resolveSelectionBarState(selection);

  return (
    <ConfirmationDialogController<number>
      title="Delete evaluation rules?"
      text={(count) =>
        `This permanently deletes ${count} rule${count === 1 ? "" : "s"} and its evaluator assignments.`
      }
      confirmLabel="Delete"
      variant="destructive"
      loading={deletePending}
      onConfirm={async () => {
        await onConfirmDelete();
      }}
    >
      {({ openDialog }) =>
        children(
          resolved ? (
            <SelectionBar
              {...resolved}
              onClear={onClear}
              actions={[
                {
                  id: "enable",
                  label: "Enable",
                  icon: Play,
                  isDisabled: !hasWriteAccess || statusChangePending,
                  disabledReason: null,
                  onClick: onEnable,
                },
                {
                  id: "disable",
                  label: "Disable",
                  icon: Pause,
                  isDisabled: !hasWriteAccess || statusChangePending,
                  disabledReason: null,
                  onClick: onDisable,
                },
                {
                  id: "delete",
                  label: "Delete",
                  icon: Trash2,
                  tone: "destructive",
                  isDisabled: !hasWriteAccess,
                  disabledReason: null,
                  onClick: () => openDialog(selectedCount),
                },
              ]}
            />
          ) : null,
        )
      }
    </ConfirmationDialogController>
  );
}
