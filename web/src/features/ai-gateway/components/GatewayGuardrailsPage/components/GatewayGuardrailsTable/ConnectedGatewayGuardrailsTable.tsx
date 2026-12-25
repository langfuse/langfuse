import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { useGatewayConnectedTargetsSelectionBar } from "@/src/features/ai-gateway/components/GatewayConnectedTargetsSelectionBar/GatewayConnectedTargetsSelectionBar";
import { GatewayGuardrailDialogController } from "@/src/features/ai-gateway/components/GatewayGuardrailDialogController/GatewayGuardrailDialogController";
import {
  GatewayGuardrailsTable,
  type GatewayGuardrailsTableProps,
} from "@/src/features/ai-gateway/components/GatewayGuardrailsPage/components/GatewayGuardrailsTable/GatewayGuardrailsTable";
import {
  useDeleteGatewayGuardrails,
  type GatewayGuardrailDeleteTargetInput,
} from "@/src/features/ai-gateway/components/GatewayGuardrailsPage/hooks/useDeleteGatewayGuardrails";
import { toAsyncTableData } from "@/src/features/ai-gateway/fns/toAsyncTableData";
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
  const { selectColumn } = useGatewayOrgTableMultiSelect<GatewayGuardrailRow>({
    tableName: "gateway-guardrails",
    selectionStore,
  });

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
              <GuardrailsTableWithSelection
                canManage={canManageGateway}
                ingestionProjectId={ingestionProjectId}
                tracesTarget={isV3Legacy ? "observations" : "traces"}
                data={toAsyncTableData(
                  guardrails,
                  rows,
                  "Guardrails could not be loaded.",
                )}
                selectColumn={selectColumn}
                onEditGuardrail={handleEditGuardrail}
                onDeleteGuardrail={handleDeleteGuardrail}
                search={table.search}
                pagination={{
                  mode: "offset",
                  totalCount,
                  ...table.pagination,
                }}
                rows={rows}
                totalCount={totalCount}
                paginationState={table.pagination.state}
                selectionStore={selectionStore}
                matching={table.matching}
                isBusy={deletion.isPending}
                onClear={clearSelection}
                onSetAppliesTo={({
                  target,
                  selectedCount,
                  singleSelectedRow,
                }) =>
                  openDialog({
                    mode: "bulkTargets",
                    target,
                    selectedCount,
                    initialAssignments: singleSelectedRow?.assignments,
                    onAfterSave: clearSelection,
                  })
                }
                onDeleteSelection={({ target, selectedCount }) =>
                  openDeleteDialog({
                    target,
                    title: `Delete ${selectedCount} ${selectedCount === 1 ? "guardrail" : "guardrails"}?`,
                    text: "Requests will no longer be checked against these guardrails.",
                    clearAfterDelete: true,
                    isBulk: true,
                  })
                }
              />
            );
          }}
        </ConfirmationDialogController>
      )}
    </GatewayGuardrailDialogController>
  );
}

function GuardrailsTableWithSelection({
  canManage,
  rows,
  totalCount,
  paginationState,
  selectionStore,
  matching,
  isBusy,
  onClear,
  onSetAppliesTo,
  onDeleteSelection,
  ...tableProps
}: Omit<GatewayGuardrailsTableProps, "selectionBar"> &
  Pick<
    Parameters<
      typeof useGatewayConnectedTargetsSelectionBar<
        GatewayGuardrailRow,
        ReturnType<typeof useGatewayGuardrailsTableState>["matching"]
      >
    >[0],
    "rows" | "totalCount" | "selectionStore" | "matching" | "isBusy" | "onClear"
  > & {
    paginationState: { pageIndex: number; pageSize: number };
    onSetAppliesTo: Parameters<
      typeof useGatewayConnectedTargetsSelectionBar<
        GatewayGuardrailRow,
        ReturnType<typeof useGatewayGuardrailsTableState>["matching"]
      >
    >[0]["onSetAppliesTo"];
    onDeleteSelection: Parameters<
      typeof useGatewayConnectedTargetsSelectionBar<
        GatewayGuardrailRow,
        ReturnType<typeof useGatewayGuardrailsTableState>["matching"]
      >
    >[0]["onDelete"];
  }) {
  const selectionBar = useGatewayConnectedTargetsSelectionBar({
    rows,
    totalCount,
    pagination: paginationState,
    selectionStore,
    matching,
    isBusy,
    onClear,
    onSetAppliesTo,
    onDelete: onDeleteSelection,
  });
  return (
    <GatewayGuardrailsTable
      {...tableProps}
      canManage={canManage}
      selectionBar={canManage ? selectionBar : null}
    />
  );
}
