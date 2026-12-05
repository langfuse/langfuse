import { useMemo } from "react";
import { useStore } from "zustand";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import {
  GatewayGuardrailDialogController,
  type GuardrailDialogState,
} from "@/src/features/ai-gateway/components/GatewayGuardrailDialogController/GatewayGuardrailDialogController";
import { GatewayTargetsSelectionBar } from "@/src/features/ai-gateway/components/GatewayTargetsSelectionBar/GatewayTargetsSelectionBar";
import { GatewayGuardrailsTable } from "@/src/features/ai-gateway/components/GatewayGuardrailsPage/components/GatewayGuardrailsTable/GatewayGuardrailsTable";
import {
  useDeleteGatewayGuardrails,
  type GatewayGuardrailDeleteTargetInput,
} from "@/src/features/ai-gateway/components/GatewayGuardrailsPage/hooks/useDeleteGatewayGuardrails";
import { useGatewayIngestionNavProjectId } from "@/src/features/ai-gateway/hooks/useGatewayIngestionNavProjectId";
import type { useGatewayGuardrailsTableState } from "@/src/features/ai-gateway/hooks/useGatewayGuardrailsTableState";
import { useGatewayOrgTableMultiSelect } from "@/src/features/ai-gateway/hooks/useGatewayOrgTableMultiSelect";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import type { GatewayGuardrailRow } from "@/src/features/ai-gateway/types/gatewayGuardrailRow";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { useQueryOrganization } from "@/src/features/organizations/hooks";

export type ConnectedGatewayGuardrailsTableProps = {
  organizationId: string;
  table: ReturnType<typeof useGatewayGuardrailsTableState>;
};

type DeleteConfirmationState = {
  target: GatewayGuardrailDeleteTargetInput;
  title: string;
  text: string;
  clearAfterDelete: boolean;
  isBulk: boolean;
};

export function ConnectedGatewayGuardrailsTable({
  organizationId,
  table,
}: ConnectedGatewayGuardrailsTableProps) {
  const { canManageGateway } = useGatewaySettingsAccess(organizationId);
  const organization = useQueryOrganization();
  const ingestionProjectId = useGatewayIngestionNavProjectId(organization);
  const { isV3Legacy } = useReadPath();
  const { guardrails, selectionStore, clearSelection } = table;
  const { deleteGuardrails, mutation: deletion } =
    useDeleteGatewayGuardrails(organizationId);

  const rows = guardrails.data?.rows;
  const totalCount = guardrails.data?.totalCount ?? null;
  const { selectColumn, multiSelect } =
    useGatewayOrgTableMultiSelect<GatewayGuardrailRow>({
      tableName: "gateway-guardrails",
      rows,
      totalCount,
      pagination: table.pagination.state,
      selectionStore,
    });

  const handleRowClick = (row: GatewayGuardrailRow) => table.toggleRow(row.id);

  return (
    <GatewayGuardrailDialogController organizationId={organizationId}>
      {({ openDialog }) => (
        <ConfirmationDialogController<DeleteConfirmationState>
          title={(state) => state.title}
          text={(state) => state.text}
          confirmLabel="Delete"
          variant="destructive"
          loading={deletion.isPending}
          error={deletion.error?.message}
          onAfterDismiss={() => deletion.reset()}
          onConfirm={async (state) => {
            const deletedCount = await deleteGuardrails(state.target, {
              isBulk: state.isBulk,
            });
            if (deletedCount === null) {
              throw new Error("Guardrails could not be deleted.");
            }
            table.clampPageAfterDelete(deletedCount);
            if (state.clearAfterDelete) clearSelection();
          }}
        >
          {({ openDialog: openDeleteDialog }) => {
            const handleEditGuardrail = (row: GatewayGuardrailRow) => {
              openDialog({ mode: "edit", guardrail: row });
            };

            const handleDeleteGuardrail = (row: GatewayGuardrailRow) => {
              openDeleteDialog({
                target: { type: "ids", ids: [row.id] },
                title: `Delete "${row.name}"?`,
                text: "Requests will no longer be checked against this guardrail.",
                clearAfterDelete: Boolean(
                  selectionStore.getState().rowSelection[row.id],
                ),
                isBulk: false,
              });
            };

            return (
              <>
                <GatewayGuardrailsTable
                  canManage={canManageGateway}
                  ingestionProjectId={ingestionProjectId}
                  tracesTarget={isV3Legacy ? "observations" : "traces"}
                  data={toTableData(guardrails)}
                  onRowClick={handleRowClick}
                  selectColumn={selectColumn}
                  multiSelect={multiSelect}
                  onEditGuardrail={handleEditGuardrail}
                  onDeleteGuardrail={handleDeleteGuardrail}
                  search={table.search}
                  pagination={{
                    mode: "offset",
                    totalCount,
                    ...table.pagination,
                  }}
                />
                {canManageGateway ? (
                  <ConnectedGuardrailsSelectionBar
                    table={table}
                    isBusy={deletion.isPending}
                    openDialog={openDialog}
                    openDeleteDialog={openDeleteDialog}
                  />
                ) : null}
              </>
            );
          }}
        </ConfirmationDialogController>
      )}
    </GatewayGuardrailDialogController>
  );
}

type ConnectedGuardrailsSelectionBarProps = {
  table: ReturnType<typeof useGatewayGuardrailsTableState>;
  isBusy: boolean;
  openDialog: (state: GuardrailDialogState) => void;
  openDeleteDialog: (state: DeleteConfirmationState) => void;
};

/** Isolates row-selection subscriptions so ticking rows does not re-render the table. */
function ConnectedGuardrailsSelectionBar({
  table,
  isBusy,
  openDialog,
  openDeleteDialog,
}: ConnectedGuardrailsSelectionBarProps) {
  const { guardrails, selectionStore, clearSelection } = table;
  const rowSelection = useStore(selectionStore, (s) => s.rowSelection);
  const selectAll = useStore(selectionStore, (s) => s.selectAll);
  const rows = guardrails.data?.rows;
  const selectedRows = useMemo(
    () => (rows ?? []).filter((row) => rowSelection[row.id]),
    [rows, rowSelection],
  );
  const totalCount = guardrails.data?.totalCount ?? null;
  const selectedCount = selectAll
    ? (totalCount ?? selectedRows.length)
    : selectedRows.length;

  const bulkTarget: GatewayGuardrailDeleteTargetInput = selectAll
    ? table.matching
    : { type: "ids", ids: selectedRows.map((row) => row.id) };

  const handleSetAppliesToSelected = () => {
    openDialog({
      mode: "bulkTargets",
      target: bulkTarget,
      selectedCount,
      initialAssignments:
        !selectAll && selectedRows.length === 1
          ? selectedRows[0]!.assignments
          : undefined,
      onAfterSave: clearSelection,
    });
  };

  const handleDeleteSelected = () => {
    openDeleteDialog({
      target: bulkTarget,
      title: `Delete ${selectedCount} ${selectedCount === 1 ? "guardrail" : "guardrails"}?`,
      text: "Requests will no longer be checked against these guardrails.",
      clearAfterDelete: true,
      isBulk: true,
    });
  };

  return (
    <GatewayTargetsSelectionBar
      selectedCount={selectedCount}
      isBusy={isBusy}
      onClear={clearSelection}
      onSetAppliesTo={handleSetAppliesToSelected}
      onDelete={handleDeleteSelected}
    />
  );
}

function toTableData(query: {
  isError: boolean;
  data?: { rows: GatewayGuardrailRow[] };
}): AsyncTableData<GatewayGuardrailRow[]> {
  if (query.isError) {
    return { status: "error", error: "Guardrails could not be loaded." };
  }
  if (!query.data) return { status: "loading" };
  return { status: "success", data: query.data.rows };
}
