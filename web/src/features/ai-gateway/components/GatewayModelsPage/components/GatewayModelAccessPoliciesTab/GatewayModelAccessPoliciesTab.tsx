import { useMemo } from "react";
import { useStore } from "zustand";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import {
  GatewayModelAccessPolicyDialogController,
  type ModelAccessPolicyDialogState,
} from "@/src/features/ai-gateway/components/GatewayModelAccessPolicyDialogController/GatewayModelAccessPolicyDialogController";
import { GatewayModelAccessPoliciesSelectionBar } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayModelAccessPoliciesTab/components/GatewayModelAccessPoliciesSelectionBar/GatewayModelAccessPoliciesSelectionBar";
import { GatewayModelAccessPoliciesTable } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayModelAccessPoliciesTab/components/GatewayModelAccessPoliciesTable/GatewayModelAccessPoliciesTable";
import { useGatewayModelAccessPoliciesTableState } from "@/src/features/ai-gateway/hooks/useGatewayModelAccessPoliciesTableState";
import { useInvalidateGatewayModelAccessPolicies } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayModelAccessPolicies";
import type { GatewayModelAccessPolicyRow } from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import { TableSelectionManager } from "@/src/features/table/components/TableSelectionManager";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
  type RouterInputs,
} from "@/src/utils/api";

export type GatewayModelAccessPoliciesTabProps = {
  organizationId: string;
};

type DeleteTarget =
  RouterInputs["aiGateway"]["modelAccessPolicies"]["delete"]["target"];

type DeleteConfirmationState = {
  target: DeleteTarget;
  title: string;
  text: string;
  clearAfterDelete: boolean;
};

export function GatewayModelAccessPoliciesTab({
  organizationId,
}: GatewayModelAccessPoliciesTabProps) {
  const table = useGatewayModelAccessPoliciesTableState(organizationId);
  const invalidatePolicies =
    useInvalidateGatewayModelAccessPolicies(organizationId);
  const { policies, selectionStore, clearSelection } = table;

  const deleteMutation = api.aiGateway.modelAccessPolicies.delete.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-model-access-policies"),
  });

  const { selectActionColumn } =
    TableSelectionManager<GatewayModelAccessPolicyRow>({
      projectId: "",
      tableName: "gateway-model-access-policies",
      setSelectedRows: selectionStore.getState().actions.setRowSelection,
      setSelectAll: selectionStore.getState().actions.setSelectAll,
      selectionStore,
    });

  const rows = policies.data?.policies;
  const totalCount = policies.data?.totalCount ?? null;
  const defaultPolicyId = policies.data?.defaultPolicyId ?? null;
  const showNoDefaultBanner =
    !policies.isPending &&
    policies.data !== undefined &&
    defaultPolicyId === null;

  const canShowSelectAllBanner =
    table.pagination.state.pageIndex === 0 &&
    totalCount !== null &&
    totalCount > table.pagination.state.pageSize &&
    (rows?.length ?? 0) > 0;
  const showSelectAllBanner = useStore(selectionStore, (s) => {
    if (!canShowSelectAllBanner || !rows) return false;
    return rows.every((row) => Boolean(s.rowSelection[row.id]));
  });
  const selectAll = useStore(selectionStore, (s) =>
    canShowSelectAllBanner ? s.selectAll : false,
  );
  const bannerRowIds = useMemo(
    () => (showSelectAllBanner && rows ? rows.map((r) => r.id) : []),
    [showSelectAllBanner, rows],
  );

  const handleRowClick = (row: GatewayModelAccessPolicyRow) =>
    table.toggleRow(row.id);

  return (
    <GatewayModelAccessPolicyDialogController
      organizationId={organizationId}
      defaultPolicyId={defaultPolicyId}
    >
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
              reportNonTrpcError(error, "ai-gateway-model-access-policies");
              throw error;
            } finally {
              await invalidatePolicies();
            }
          }}
        >
          {({ openDialog: openDeleteDialog }) => {
            const handleEditPolicy = (row: GatewayModelAccessPolicyRow) => {
              openDialog({ mode: "edit", policy: row });
            };

            const handleDeletePolicy = (row: GatewayModelAccessPolicyRow) => {
              openDeleteDialog({
                target: { type: "ids", ids: [row.id] },
                title: `Delete "${row.name}"?`,
                text: "Callers covered only by this policy will lose access to the models it granted unless another policy applies to them.",
                clearAfterDelete: Boolean(
                  selectionStore.getState().rowSelection[row.id],
                ),
              });
            };

            return (
              <div className="flex h-full min-h-0 flex-col gap-3">
                {showNoDefaultBanner ? (
                  <Banner variant="info" title="No default policy">
                    Callers without a matching policy have no model access.
                    Assign a policy to Everyone (default) to set a fallback.
                  </Banner>
                ) : null}
                <div className="min-h-0 flex-1">
                  <GatewayModelAccessPoliciesTable
                    data={toTableData(policies, rows)}
                    selectColumn={selectActionColumn}
                    multiSelect={{
                      selectAll,
                      setSelectAll:
                        selectionStore.getState().actions.setSelectAll,
                      selectedRowIds: bannerRowIds,
                      setRowSelection:
                        selectionStore.getState().actions.setRowSelection,
                      pageSize: table.pagination.state.pageSize,
                      pageIndex: table.pagination.state.pageIndex,
                      totalCount,
                    }}
                    search={table.search}
                    pagination={{
                      mode: "offset",
                      totalCount,
                      ...table.pagination,
                    }}
                    onRowClick={handleRowClick}
                    onEditPolicy={handleEditPolicy}
                    onDeletePolicy={handleDeletePolicy}
                  />
                </div>
                <ConnectedPoliciesSelectionBar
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
    </GatewayModelAccessPolicyDialogController>
  );
}

function ConnectedPoliciesSelectionBar({
  rows,
  totalCount,
  selectionStore,
  matching,
  isBusy,
  onClear,
  onOpenDialog,
  onOpenDeleteDialog,
}: {
  rows: GatewayModelAccessPolicyRow[];
  totalCount: number | null;
  selectionStore: ReturnType<
    typeof useGatewayModelAccessPoliciesTableState
  >["selectionStore"];
  matching: { type: "matching"; searchQuery?: string };
  isBusy: boolean;
  onClear: () => void;
  onOpenDialog: (state: ModelAccessPolicyDialogState) => void;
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
      singleSelectedPolicyId:
        !selectAll && selectedRows.length === 1
          ? selectedRows[0]!.id
          : undefined,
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
        ? "1 selected policy"
        : `${selectedCount} selected policies`;
    onOpenDeleteDialog({
      target,
      title: `Delete ${label}?`,
      text: "Callers covered only by these policies will lose access to the models they granted unless another policy applies to them.",
      clearAfterDelete: true,
    });
  };

  return (
    <GatewayModelAccessPoliciesSelectionBar
      selectedCount={selectedCount}
      isBusy={isBusy}
      onClear={onClear}
      onSetAppliesTo={handleSetAppliesTo}
      onDelete={handleDeleteSelected}
    />
  );
}

function toTableData(
  query: ReturnType<typeof useGatewayModelAccessPoliciesTableState>["policies"],
  rows: GatewayModelAccessPolicyRow[] | undefined,
): AsyncTableData<GatewayModelAccessPolicyRow[]> {
  if (query.isPending) return { status: "loading" };
  if (query.isError) return { status: "error", error: query.error.message };
  return { status: "success", data: rows ?? [] };
}
