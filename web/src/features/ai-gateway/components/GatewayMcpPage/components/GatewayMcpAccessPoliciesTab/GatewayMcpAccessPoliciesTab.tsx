import { GatewayMcpAccessPolicyDialogController } from "@/src/features/ai-gateway/components/GatewayMcpAccessPolicyDialogController/GatewayMcpAccessPolicyDialogController";
import { GatewayMcpAccessPoliciesTable } from "@/src/features/ai-gateway/components/GatewayMcpPage/components/GatewayMcpAccessPoliciesTab/components/GatewayMcpAccessPoliciesTable/GatewayMcpAccessPoliciesTable";
import { GatewayTargetsTableTabShell } from "@/src/features/ai-gateway/components/GatewayTargetsTableTabShell/GatewayTargetsTableTabShell";
import { toAsyncTableData } from "@/src/features/ai-gateway/fns/toAsyncTableData";
import { useGatewayMcpAccessPoliciesTableState } from "@/src/features/ai-gateway/hooks/useGatewayMcpAccessPoliciesTableState";
import { useInvalidateGatewayMcpAccessPolicies } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpAccessPolicies";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";

export type GatewayMcpAccessPoliciesTabProps = {
  organizationId: string;
};

const DELETE_COPY = {
  singular: "policy",
  plural: "policies",
  deleteSingleText:
    "Callers covered only by this policy will lose access to the MCP tools it granted unless another policy applies to them.",
  deleteManyText:
    "Callers covered only by these policies will lose access to the MCP tools they granted unless another policy applies to them.",
};

const NO_DEFAULT_BANNER = {
  title: "No default policy",
  message:
    "Callers without a matching policy have no MCP tool access. Assign a policy to Everyone (default) to set a fallback.",
};

export function GatewayMcpAccessPoliciesTab({
  organizationId,
}: GatewayMcpAccessPoliciesTabProps) {
  const table = useGatewayMcpAccessPoliciesTableState(organizationId);
  const invalidatePolicies =
    useInvalidateGatewayMcpAccessPolicies(organizationId);
  const { policies, selectionStore, clearSelection } = table;

  const deleteMutation = api.aiGateway.mcpAccessPolicies.delete.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-access-policies"),
  });

  const rows = policies.data?.policies;
  const totalCount = policies.data?.totalCount ?? null;
  const defaultPolicyId = policies.data?.defaultPolicyId ?? null;
  const showNoDefaultBanner =
    !policies.isPending &&
    policies.data !== undefined &&
    defaultPolicyId === null;

  return (
    <GatewayMcpAccessPolicyDialogController
      organizationId={organizationId}
      defaultPolicyId={defaultPolicyId}
    >
      {({ openDialog }) => (
        <GatewayTargetsTableTabShell
          tableName="gateway-mcp-access-policies"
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
          errorReportScope="ai-gateway-mcp-access-policies"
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
            <GatewayMcpAccessPoliciesTable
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
    </GatewayMcpAccessPolicyDialogController>
  );
}
