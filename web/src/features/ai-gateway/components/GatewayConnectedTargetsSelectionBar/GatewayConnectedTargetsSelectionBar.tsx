import { useMemo } from "react";
import { useStore } from "zustand";

import type { TableSelectionStore } from "@/src/components/table/table-selection-store";
import { GatewayTargetsSelectionBar } from "@/src/features/ai-gateway/components/GatewayTargetsSelectionBar/GatewayTargetsSelectionBar";

type GatewayTargetsSelectionAction<
  TRow extends { id: string },
  TMatching extends { type: "matching" },
> = {
  target: TMatching | { type: "ids"; ids: string[] };
  selectedCount: number;
  singleSelectedRow: TRow | undefined;
};

export type GatewayConnectedTargetsSelectionBarProps<
  TRow extends { id: string },
  TMatching extends { type: "matching" },
> = {
  rows: readonly TRow[] | undefined;
  totalCount: number | null;
  selectionStore: TableSelectionStore;
  matching: TMatching;
  isBusy: boolean;
  onClear: () => void;
  onSetAppliesTo: (
    selection: GatewayTargetsSelectionAction<TRow, TMatching>,
  ) => void;
  onDelete: (selection: GatewayTargetsSelectionAction<TRow, TMatching>) => void;
};

/**
 * Isolates row-selection subscriptions so ticking rows does not re-render the
 * table, shared by guardrails, model access policies, and rate limits.
 */
export function GatewayConnectedTargetsSelectionBar<
  TRow extends { id: string },
  TMatching extends { type: "matching" },
>({
  rows,
  totalCount,
  selectionStore,
  matching,
  isBusy,
  onClear,
  onSetAppliesTo,
  onDelete,
}: GatewayConnectedTargetsSelectionBarProps<TRow, TMatching>) {
  const rowSelection = useStore(selectionStore, (s) => s.rowSelection);
  const selectAll = useStore(selectionStore, (s) => s.selectAll);

  const selectedIds = useMemo(
    () => Object.keys(rowSelection).filter((id) => rowSelection[id]),
    [rowSelection],
  );
  const selectedRows = useMemo(
    () => (rows ?? []).filter((row) => rowSelection[row.id]),
    [rows, rowSelection],
  );
  const selectedCount =
    selectAll && totalCount !== null ? totalCount : selectedIds.length;
  const target: TMatching | { type: "ids"; ids: string[] } = selectAll
    ? matching
    : { type: "ids", ids: selectedIds };
  const singleSelectedRow =
    !selectAll && selectedRows.length === 1 ? selectedRows[0] : undefined;

  const selection: GatewayTargetsSelectionAction<TRow, TMatching> = {
    target,
    selectedCount,
    singleSelectedRow,
  };

  const handleSetAppliesTo = () => onSetAppliesTo(selection);
  const handleDelete = () => onDelete(selection);

  return (
    <GatewayTargetsSelectionBar
      selectedCount={selectedCount}
      isBusy={isBusy}
      onClear={onClear}
      onSetAppliesTo={handleSetAppliesTo}
      onDelete={handleDelete}
    />
  );
}
