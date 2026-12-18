import type { ReactNode } from "react";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import type { TableSelectionStore } from "@/src/components/table/table-selection-store";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import { GatewayConnectedTargetsSelectionBar } from "@/src/features/ai-gateway/components/GatewayConnectedTargetsSelectionBar/GatewayConnectedTargetsSelectionBar";
import { SelectionBarSlotProvider } from "@/src/components/design-system/SelectionBarSlotProvider/SelectionBarSlotProvider";
import { useGatewayOrgTableMultiSelect } from "@/src/features/ai-gateway/hooks/useGatewayOrgTableMultiSelect";
import { reportNonTrpcError } from "@/src/utils/api";

type GatewaySelectionTarget =
  | { type: "ids"; ids: string[] }
  | { type: "matching"; searchQuery?: string };

type DeleteConfirmationState = {
  target: GatewaySelectionTarget;
  title: string;
  text: string;
  clearAfterDelete: boolean;
};

export type GatewayTargetsTableTabShellProps<
  TRow extends { id: string; name: string },
> = {
  tableName: string;
  rows: readonly TRow[] | undefined;
  totalCount: number | null;
  pagination: { pageIndex: number; pageSize: number };
  selectionStore: TableSelectionStore;
  matching: { type: "matching"; searchQuery?: string };
  clearSelection: () => void;
  clampPageAfterDelete: (deletedCount: number) => void;
  invalidate: () => Promise<void>;
  deleteMutation: {
    isPending: boolean;
    error: { message: string } | null;
    reset: () => void;
    deleteTarget: (target: GatewaySelectionTarget) => Promise<{
      deletedCount: number;
    }>;
  };
  errorReportScope: string;
  copy: {
    singular: string;
    plural: string;
    deleteSingleText: string;
    deleteManyText: string;
  };
  infoBanner?: { title: string; message: string } | null;
  onSetAppliesTo: (selection: {
    target: GatewaySelectionTarget;
    selectedCount: number;
    singleSelectedRow?: TRow;
  }) => void;
  children: (controls: {
    selectColumn: LangfuseColumnDef<TRow>;
    onDeleteRow: (row: TRow) => void;
  }) => ReactNode;
};

/**
 * Shared multi-select, single/bulk delete confirmation, and "Applies to"
 * selection bar shell for target-assigned AI Gateway policy tables.
 */
export function GatewayTargetsTableTabShell<
  TRow extends { id: string; name: string },
>({
  tableName,
  rows,
  totalCount,
  pagination,
  selectionStore,
  matching,
  clearSelection,
  clampPageAfterDelete,
  invalidate,
  deleteMutation,
  errorReportScope,
  copy,
  infoBanner,
  onSetAppliesTo,
  children,
}: GatewayTargetsTableTabShellProps<TRow>) {
  const { selectColumn } = useGatewayOrgTableMultiSelect<TRow>({
    tableName,
    selectionStore,
    selectColumnSize: 40,
  });

  return (
    <ConfirmationDialogController<DeleteConfirmationState>
      title={(state) => state.title}
      text={(state) => state.text}
      confirmLabel="Delete"
      variant="destructive"
      loading={deleteMutation.isPending}
      error={deleteMutation.error?.message}
      onAfterDismiss={() => deleteMutation.reset()}
      onConfirm={async (state) => {
        try {
          const result = await deleteMutation.deleteTarget(state.target);
          clampPageAfterDelete(result.deletedCount);
          if (state.clearAfterDelete) clearSelection();
        } catch (error) {
          reportNonTrpcError(error, errorReportScope);
          throw error;
        } finally {
          await invalidate();
        }
      }}
    >
      {({ openDialog: openDeleteDialog }) => {
        const onDeleteRow = (row: TRow) => {
          openDeleteDialog({
            target: { type: "ids", ids: [row.id] },
            title: `Delete "${row.name}"?`,
            text: copy.deleteSingleText,
            clearAfterDelete: Boolean(
              selectionStore.getState().rowSelection[row.id],
            ),
          });
        };

        return (
          <SelectionBarSlotProvider>
            <div className="flex h-full min-h-0 flex-col gap-3">
              {infoBanner ? (
                <Banner variant="info" title={infoBanner.title}>
                  {infoBanner.message}
                </Banner>
              ) : null}
              <div className="min-h-0 flex-1">
                {children({ selectColumn, onDeleteRow })}
              </div>
              <GatewayConnectedTargetsSelectionBar
                rows={rows}
                totalCount={totalCount}
                pagination={pagination}
                selectionStore={selectionStore}
                matching={matching}
                isBusy={deleteMutation.isPending}
                onClear={clearSelection}
                onSetAppliesTo={onSetAppliesTo}
                onDelete={({ target, selectedCount }) => {
                  const label =
                    selectedCount === 1
                      ? `1 selected ${copy.singular}`
                      : `${selectedCount} selected ${copy.plural}`;
                  openDeleteDialog({
                    target,
                    title: `Delete ${label}?`,
                    text: copy.deleteManyText,
                    clearAfterDelete: true,
                  });
                }}
              />
            </div>
          </SelectionBarSlotProvider>
        );
      }}
    </ConfirmationDialogController>
  );
}
