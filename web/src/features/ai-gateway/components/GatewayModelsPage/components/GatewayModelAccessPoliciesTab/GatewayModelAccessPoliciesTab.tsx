import { useMemo } from "react";
import { useStore } from "zustand";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import {
  GatewayModelAccessPolicyDialogController,
  type ModelAccessPolicyDialogState,
} from "@/src/features/ai-gateway/components/GatewayModelAccessPolicyDialogController/GatewayModelAccessPolicyDialogController";
import { GatewayModelAccessPoliciesSelectionBar } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayModelAccessPoliciesTab/components/GatewayModelAccessPoliciesSelectionBar/GatewayModelAccessPoliciesSelectionBar";
import { GatewayModelAccessPoliciesTable } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayModelAccessPoliciesTab/components/GatewayModelAccessPoliciesTable/GatewayModelAccessPoliciesTable";
import { GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS } from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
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
  const resetDefaultMutation =
    api.aiGateway.modelAccessPolicies.updateDefault.useMutation({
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

  const customRows = policies.data?.policies;
  const totalCount = policies.data?.totalCount ?? null;
  const defaultPolicy = policies.data?.defaultPolicy;
  const searchNeedle = table.search.value.trim().toLowerCase();
  const showDefaultRow =
    table.pagination.state.pageIndex === 0 &&
    (searchNeedle.length === 0 || "default".includes(searchNeedle));

  const tableRows = useMemo(() => {
    if (!customRows) return undefined;
    return showDefaultRow && defaultPolicy
      ? [defaultPolicy, ...customRows]
      : customRows;
  }, [customRows, defaultPolicy, showDefaultRow]);

  const canShowSelectAllBanner =
    table.pagination.state.pageIndex === 0 &&
    totalCount !== null &&
    totalCount > table.pagination.state.pageSize &&
    (customRows?.length ?? 0) > 0;
  const showSelectAllBanner = useStore(selectionStore, (s) => {
    if (!canShowSelectAllBanner || !customRows) return false;
    return customRows.every((row) => Boolean(s.rowSelection[row.id]));
  });
  const selectAll = useStore(selectionStore, (s) =>
    canShowSelectAllBanner ? s.selectAll : false,
  );
  const bannerRowIds = useMemo(
    () =>
      showSelectAllBanner && customRows ? customRows.map((r) => r.id) : [],
    [showSelectAllBanner, customRows],
  );

  const handleRowClick = (row: GatewayModelAccessPolicyRow) => {
    if (row.isDefault) return;
    table.toggleRow(row.id);
  };

  return (
    <GatewayModelAccessPolicyDialogController organizationId={organizationId}>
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
              if (row.isDefault) {
                openDialog({
                  mode: "editDefault",
                  initialPatterns: row.allowedModels,
                });
                return;
              }
              openDialog({ mode: "edit", policy: row });
            };

            const handleDeletePolicy = (row: GatewayModelAccessPolicyRow) => {
              openDeleteDialog({
                target: { type: "ids", ids: [row.id] },
                title: `Delete "${row.name}"?`,
                text: "Callers assigned to this policy will lose the models it granted unless another policy allows them.",
                clearAfterDelete: Boolean(
                  selectionStore.getState().rowSelection[row.id],
                ),
              });
            };

            const handleResetDefault = async () => {
              try {
                await resetDefaultMutation.mutateAsync({
                  orgId: organizationId,
                  allowedModels: [
                    ...GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS,
                  ],
                });
              } catch (error) {
                reportNonTrpcError(error, "ai-gateway-model-access-policies");
              } finally {
                await invalidatePolicies();
              }
            };

            return (
              <>
                <GatewayModelAccessPoliciesTable
                  data={toTableData(policies, tableRows)}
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
                  onResetDefault={handleResetDefault}
                />
                <ConnectedPoliciesSelectionBar
                  customRows={customRows ?? []}
                  totalCount={totalCount}
                  selectionStore={selectionStore}
                  matching={table.matching}
                  isBusy={deleteMutation.isPending}
                  onClear={clearSelection}
                  onOpenDialog={openDialog}
                  onOpenDeleteDialog={openDeleteDialog}
                />
              </>
            );
          }}
        </ConfirmationDialogController>
      )}
    </GatewayModelAccessPolicyDialogController>
  );
}

function ConnectedPoliciesSelectionBar({
  customRows,
  totalCount,
  selectionStore,
  matching,
  isBusy,
  onClear,
  onOpenDialog,
  onOpenDeleteDialog,
}: {
  customRows: GatewayModelAccessPolicyRow[];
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
  const customRowIds = new Set(customRows.map((row) => row.id));
  const selectedIds = Object.keys(rowSelection).filter(
    (id) => rowSelection[id] && customRowIds.has(id),
  );
  const selectedCount =
    selectAll && totalCount !== null ? totalCount : selectedIds.length;
  const target: DeleteTarget = selectAll
    ? matching
    : { type: "ids", ids: selectedIds };

  const handleSetAppliesTo = () => {
    const selectedRows = customRows.filter((row) =>
      selectedIds.includes(row.id),
    );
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
        ? "1 selected policy"
        : `${selectedCount} selected policies`;
    onOpenDeleteDialog({
      target,
      title: `Delete ${label}?`,
      text: "Callers assigned to these policies will lose the models they granted unless another policy allows them.",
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
