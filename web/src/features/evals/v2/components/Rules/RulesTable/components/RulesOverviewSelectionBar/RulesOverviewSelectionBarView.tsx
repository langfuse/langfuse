import { useState } from "react";
import { Pause, Play, Trash2 } from "@langfuse/icons";
import { RulesOverviewDeleteDialog } from "@/src/features/evals/v2/components/Rules/RulesTable/components/RulesOverviewSelectionBar/RulesOverviewDeleteDialog";
import {
  SelectionBar,
  type SelectionBarProps,
} from "@/src/components/design-system/SelectionBar/SelectionBar";
import {
  resolveSelectionBarState,
  type CrossPageSelection,
} from "@/src/components/table/data-table-multi-select-actions/resolveSelectionBarState";

export type RulesOverviewSelectionBarViewProps = {
  selectedCount: number;
  selection: CrossPageSelection;
  hasWriteAccess: boolean;
  statusChangePending: boolean;
  deletePending: boolean;
  onClear: () => void;
  onEnable: () => void;
  onDisable: () => void;
  onConfirmDelete: () => Promise<unknown>;
};

export function rulesOverviewSelectionBarProps(
  props: RulesOverviewSelectionBarViewProps & { onDelete: () => void },
): SelectionBarProps | null {
  const resolved = resolveSelectionBarState(props.selection);
  if (!resolved) return null;
  return {
    ...resolved,
    onClear: props.onClear,
    actions: [
      {
        id: "enable",
        label: "Enable",
        icon: Play,
        isDisabled: !props.hasWriteAccess || props.statusChangePending,
        disabledReason: null,
        onClick: props.onEnable,
      },
      {
        id: "disable",
        label: "Disable",
        icon: Pause,
        isDisabled: !props.hasWriteAccess || props.statusChangePending,
        disabledReason: null,
        onClick: props.onDisable,
      },
      {
        id: "delete",
        label: "Delete",
        icon: Trash2,
        tone: "destructive",
        isDisabled: !props.hasWriteAccess,
        disabledReason: null,
        onClick: props.onDelete,
      },
    ],
  };
}

/** Storybook surface: the bar and its delete dialog, with no slot. */
export function RulesOverviewSelectionBarView(
  props: RulesOverviewSelectionBarViewProps,
) {
  const [deleteRequest, setDeleteRequest] = useState<number | null>(null);
  const selectionBar = rulesOverviewSelectionBarProps({
    ...props,
    onDelete: () => setDeleteRequest(props.selectedCount),
  });
  return (
    <>
      {selectionBar ? <SelectionBar {...selectionBar} /> : null}
      <RulesOverviewDeleteDialog
        deleteRequest={deleteRequest}
        onRequestConsumed={() => setDeleteRequest(null)}
        deletePending={props.deletePending}
        onConfirmDelete={props.onConfirmDelete}
      />
    </>
  );
}
