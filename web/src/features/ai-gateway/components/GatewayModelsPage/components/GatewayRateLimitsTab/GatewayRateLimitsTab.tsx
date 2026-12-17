import { GatewayRateLimitDialogController } from "@/src/features/ai-gateway/components/GatewayRateLimitDialogController/GatewayRateLimitDialogController";
import { GatewayRateLimitsTable } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayRateLimitsTab/components/GatewayRateLimitsTable/GatewayRateLimitsTable";
import { GatewayTargetsTableTabShell } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayTargetsTableTabShell/GatewayTargetsTableTabShell";
import { toAsyncTableData } from "@/src/features/ai-gateway/fns/toAsyncTableData";
import { useGatewayRateLimitsTableState } from "@/src/features/ai-gateway/hooks/useGatewayRateLimitsTableState";
import { useInvalidateGatewayRateLimits } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayRateLimits";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";

export type GatewayRateLimitsTabProps = {
  organizationId: string;
};

const DELETE_COPY = {
  singular: "rate limit",
  plural: "rate limits",
  deleteSingleText:
    "Requests matching this rule will no longer be capped by it.",
  deleteManyText:
    "Requests matching these rules will no longer be capped by them.",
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

  return (
    <GatewayRateLimitDialogController organizationId={organizationId}>
      {({ openDialog }) => (
        <GatewayTargetsTableTabShell
          tableName="gateway-rate-limits"
          rows={rows}
          totalCount={totalCount}
          pagination={table.pagination.state}
          selectionStore={selectionStore}
          matching={table.matching}
          clearSelection={clearSelection}
          clampPageAfterDelete={table.clampPageAfterDelete}
          invalidate={invalidateRateLimits}
          deleteMutation={{
            isPending: deleteMutation.isPending,
            error: deleteMutation.error,
            reset: deleteMutation.reset,
            deleteTarget: (target) =>
              deleteMutation.mutateAsync({ orgId: organizationId, target }),
          }}
          errorReportScope="ai-gateway-rate-limits"
          copy={DELETE_COPY}
          onSetAppliesTo={({ target, selectedCount, singleSelectedRow }) =>
            openDialog({
              mode: "bulkTargets",
              target,
              selectedCount,
              initialAssignments: singleSelectedRow?.assignments,
              onAfterSave: clearSelection,
            })
          }
        >
          {({ selectColumn, multiSelect, onDeleteRow }) => (
            <GatewayRateLimitsTable
              data={toAsyncTableData(rateLimits, rows)}
              selectColumn={selectColumn}
              multiSelect={multiSelect}
              search={table.search}
              pagination={{
                mode: "offset",
                totalCount,
                ...table.pagination,
              }}
              onRowClick={(row) => table.toggleRow(row.id)}
              onEditRateLimit={(rateLimit) =>
                openDialog({ mode: "edit", rateLimit })
              }
              onDeleteRateLimit={onDeleteRow}
            />
          )}
        </GatewayTargetsTableTabShell>
      )}
    </GatewayRateLimitDialogController>
  );
}
