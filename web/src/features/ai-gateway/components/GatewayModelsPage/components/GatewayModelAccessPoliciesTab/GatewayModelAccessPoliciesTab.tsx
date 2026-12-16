import { GatewayModelAccessPolicyDialogController } from "@/src/features/ai-gateway/components/GatewayModelAccessPolicyDialogController/GatewayModelAccessPolicyDialogController";
import { GatewayModelAccessPoliciesTable } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayModelAccessPoliciesTab/components/GatewayModelAccessPoliciesTable/GatewayModelAccessPoliciesTable";
import { GatewayTargetsTableTabShell } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayTargetsTableTabShell/GatewayTargetsTableTabShell";
import { toAsyncTableData } from "@/src/features/ai-gateway/fns/toAsyncTableData";
import { useGatewayModelAccessPoliciesTableState } from "@/src/features/ai-gateway/hooks/useGatewayModelAccessPoliciesTableState";
import { useInvalidateGatewayModelAccessPolicies } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayModelAccessPolicies";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";

export type GatewayModelAccessPoliciesTabProps = {
  organizationId: string;
};

const DELETE_COPY = {
  singular: "policy",
  plural: "policies",
  deleteSingleText:
    "Callers covered only by this policy will lose access to the models it granted unless another policy applies to them.",
  deleteManyText:
    "Callers covered only by these policies will lose access to the models they granted unless another policy applies to them.",
};

const NO_DEFAULT_BANNER = {
  title: "No default policy",
  message:
    "Callers without a matching policy have no model access. Assign a policy to Everyone (default) to set a fallback.",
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

  const rows = policies.data?.policies;
  const totalCount = policies.data?.totalCount ?? null;
  const defaultPolicyId = policies.data?.defaultPolicyId ?? null;
  const showNoDefaultBanner =
    !policies.isPending &&
    policies.data !== undefined &&
    defaultPolicyId === null;

  return (
    <GatewayModelAccessPolicyDialogController
      organizationId={organizationId}
      defaultPolicyId={defaultPolicyId}
    >
      {({ openDialog }) => (
        <GatewayTargetsTableTabShell
          tableName="gateway-model-access-policies"
          rows={rows}
          totalCount={totalCount}
          pagination={table.pagination.state}
          selectionStore={selectionStore}
          matching={table.matching}
          clearSelection={clearSelection}
          clampPageAfterDelete={table.clampPageAfterDelete}
          invalidate={invalidatePolicies}
          deleteMutation={{
            isPending: deleteMutation.isPending,
            error: deleteMutation.error,
            reset: deleteMutation.reset,
            deleteTarget: (target) =>
              deleteMutation.mutateAsync({ orgId: organizationId, target }),
          }}
          errorReportScope="ai-gateway-model-access-policies"
          copy={DELETE_COPY}
          infoBanner={showNoDefaultBanner ? NO_DEFAULT_BANNER : null}
          onSetAppliesTo={({ target, selectedCount, singleSelectedRow }) =>
            openDialog({
              mode: "bulkTargets",
              target,
              selectedCount,
              singleSelectedPolicyId: singleSelectedRow?.id,
              initialAssignments: singleSelectedRow?.assignments,
              onAfterSave: clearSelection,
            })
          }
        >
          {({ selectColumn, multiSelect, onDeleteRow }) => (
            <GatewayModelAccessPoliciesTable
              data={toAsyncTableData(policies, rows)}
              selectColumn={selectColumn}
              multiSelect={multiSelect}
              search={table.search}
              pagination={{
                mode: "offset",
                totalCount,
                ...table.pagination,
              }}
              onRowClick={(row) => table.toggleRow(row.id)}
              onEditPolicy={(policy) => openDialog({ mode: "edit", policy })}
              onDeletePolicy={onDeleteRow}
            />
          )}
        </GatewayTargetsTableTabShell>
      )}
    </GatewayModelAccessPolicyDialogController>
  );
}
