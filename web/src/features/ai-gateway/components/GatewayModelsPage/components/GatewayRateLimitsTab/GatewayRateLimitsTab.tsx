import { useStore } from "zustand";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import {
  GatewayRateLimitDialogController,
  type RateLimitDialogState,
} from "@/src/features/ai-gateway/components/GatewayRateLimitDialogController/GatewayRateLimitDialogController";
import { GatewayTargetsSelectionBar } from "@/src/features/ai-gateway/components/GatewayTargetsSelectionBar/GatewayTargetsSelectionBar";
import { GatewayRateLimitsTable } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayRateLimitsTab/components/GatewayRateLimitsTable/GatewayRateLimitsTable";
import { useGatewayOrgTableMultiSelect } from "@/src/features/ai-gateway/hooks/useGatewayOrgTableMultiSelect";
import { useGatewayRateLimitsTableState } from "@/src/features/ai-gateway/hooks/useGatewayRateLimitsTableState";
import { useInvalidateGatewayRateLimits } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayRateLimits";
import type { GatewayRateLimitRow } from "@/src/features/ai-gateway/types/gatewayRateLimit";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
  type RouterInputs,
} from "@/src/utils/api";

export type GatewayRateLimitsTabProps = {
  organizationId: string;
};

type DeleteTarget = RouterInputs["aiGateway"]["rateLimits"]["delete"]["target"];

type DeleteConfirmationState = {
  target: DeleteTarget;
  title: string;
  text: string;
  clearAfterDelete: boolean;
};

export function GatewayRateLimitsTab({
  organizationId,
}: GatewayRateLimitsTabProps) {
  const table = useGatewayRateLimitsTableState(organizationId);
  const invalidateRateLimits = useInvalidateGatewayRateLimits(organizationId);
  const { rateLimits, selectionStore, clearSelection } = table;

  const deleteMutation = api.aiGateway.rateLimits.delete.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-rate-limits"),
  });

  const rows = rateLimits.data?.policies;
  const totalCount = rateLimits.data?.totalCount ?? null;

  const { selectColumn, multiSelect } =
    useGatewayOrgTableMultiSelect<GatewayRateLimitRow>({
      tableName: "gateway-rate-limits",
      rows,
      totalCount,
      pagination: table.pagination.state,
      selectionStore,
    });

  const handleRowClick = (row: GatewayRateLimitRow) => table.toggleRow(row.id);

  return (
    <GatewayRateLimitDialogController organizationId={organizationId}>
      {({ openDialog }) => (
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
              const result = await deleteMutation.mutateAsync({
                orgId: organizationId,
                target: state.target,
              });
              table.clampPageAfterDelete(result.deletedCount);
              if (state.clearAfterDelete) clearSelection();
            } catch (error) {
              reportNonTrpcError(error, "ai-gateway-rate-limits");
              throw error;
            } finally {
              await invalidateRateLimits();
            }
          }}
        >
          {({ openDialog: openDeleteDialog }) => {
            const handleEditRateLimit = (row: GatewayRateLimitRow) => {
              openDialog({ mode: "edit", rateLimit: row });
            };

            const handleDeleteRateLimit = (row: GatewayRateLimitRow) => {
              openDeleteDialog({
                target: { type: "ids", ids: [row.id] },
                title: `Delete "${row.name}"?`,
                text: "Requests matching this rule will no longer be capped by it.",
                clearAfterDelete: Boolean(
                  selectionStore.getState().rowSelection[row.id],
                ),
              });
            };

            return (
              <div className="flex h-full min-h-0 flex-col gap-3">
                <div className="min-h-0 flex-1">
                  <GatewayRateLimitsTable
                    data={toTableData(rateLimits, rows)}
                    selectColumn={selectColumn}
                    multiSelect={multiSelect}
                    search={table.search}
                    pagination={{
                      mode: "offset",
                      totalCount,
                      ...table.pagination,
                    }}
                    onRowClick={handleRowClick}
                    onEditRateLimit={handleEditRateLimit}
                    onDeleteRateLimit={handleDeleteRateLimit}
                  />
                </div>
                <ConnectedRateLimitsSelectionBar
                  rows={rows ?? []}
                  totalCount={totalCount}
                  selectionStore={selectionStore}
                  matching={table.matching}
                  isBusy={deleteMutation.isPending}
                  onClear={clearSelection}
                  onOpenDialog={openDialog}
                  onOpenDeleteDialog={openDeleteDialog}
                />
              </div>
            );
          }}
        </ConfirmationDialogController>
      )}
    </GatewayRateLimitDialogController>
  );
}

function ConnectedRateLimitsSelectionBar({
  rows,
  totalCount,
  selectionStore,
  matching,
  isBusy,
  onClear,
  onOpenDialog,
  onOpenDeleteDialog,
}: {
  rows: GatewayRateLimitRow[];
  totalCount: number | null;
  selectionStore: ReturnType<
    typeof useGatewayRateLimitsTableState
  >["selectionStore"];
  matching: { type: "matching"; searchQuery?: string };
  isBusy: boolean;
  onClear: () => void;
  onOpenDialog: (state: RateLimitDialogState) => void;
  onOpenDeleteDialog: (state: DeleteConfirmationState) => void;
}) {
  const rowSelection = useStore(selectionStore, (s) => s.rowSelection);
  const selectAll = useStore(selectionStore, (s) => s.selectAll);
  const selectedIds = Object.keys(rowSelection).filter(
    (id) => rowSelection[id],
  );
  const selectedCount =
    selectAll && totalCount !== null ? totalCount : selectedIds.length;
  const target: DeleteTarget = selectAll
    ? matching
    : { type: "ids", ids: selectedIds };

  const handleSetAppliesTo = () => {
    const selectedRows = rows.filter((row) => selectedIds.includes(row.id));
    onOpenDialog({
      mode: "bulkTargets",
      target,
      selectedCount,
      initialAssignments:
        !selectAll && selectedRows.length === 1
          ? selectedRows[0]!.assignments
          : undefined,
      onAfterSave: onClear,
    });
  };

  const handleDeleteSelected = () => {
    const label =
      selectedCount === 1
        ? "1 selected rate limit"
        : `${selectedCount} selected rate limits`;
    onOpenDeleteDialog({
      target,
      title: `Delete ${label}?`,
      text: "Requests matching these rules will no longer be capped by them.",
      clearAfterDelete: true,
    });
  };

  return (
    <GatewayTargetsSelectionBar
      selectedCount={selectedCount}
      isBusy={isBusy}
      onClear={onClear}
      onSetAppliesTo={handleSetAppliesTo}
      onDelete={handleDeleteSelected}
    />
  );
}

function toTableData(
  query: ReturnType<typeof useGatewayRateLimitsTableState>["rateLimits"],
  rows: GatewayRateLimitRow[] | undefined,
): AsyncTableData<GatewayRateLimitRow[]> {
  if (query.isPending) return { status: "loading" };
  if (query.isError) return { status: "error", error: query.error.message };
  return { status: "success", data: rows ?? [] };
}
