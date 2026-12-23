import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { GatewayVirtualModelDialogController } from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/GatewayVirtualModelDialogController";
import { toAsyncTableData } from "@/src/features/ai-gateway/fns/toAsyncTableData";
import { useGatewayVirtualModelsTableState } from "@/src/features/ai-gateway/hooks/useGatewayVirtualModelsTableState";
import { useInvalidateGatewayVirtualModels } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayVirtualModels";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import { GatewayVirtualModelsTable } from "./components/GatewayVirtualModelsTable/GatewayVirtualModelsTable";

export type GatewayVirtualModelsTabProps = {
  organizationId: string;
};

type DeleteConfirmationState = {
  id: string;
  fullSlug: string;
};

export function GatewayVirtualModelsTab({
  organizationId,
}: GatewayVirtualModelsTabProps) {
  const table = useGatewayVirtualModelsTableState(organizationId);
  const invalidateVirtualModels =
    useInvalidateGatewayVirtualModels(organizationId);
  const { virtualModels } = table;

  const deleteMutation = api.aiGateway.virtualModels.delete.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-virtual-models"),
  });

  const rows = virtualModels.data?.virtualModels;
  const totalCount = virtualModels.data?.totalCount ?? null;

  return (
    <GatewayVirtualModelDialogController organizationId={organizationId}>
      {({ openDialog }) => (
        <ConfirmationDialogController<DeleteConfirmationState>
          title={(state) => `Delete "${state.fullSlug}"?`}
          text="Callers requesting this virtual model will receive a not-found error until it is recreated."
          confirmLabel="Delete"
          variant="destructive"
          loading={deleteMutation.isPending}
          error={deleteMutation.error?.message}
          onAfterDismiss={() => deleteMutation.reset()}
          onConfirm={async (state) => {
            try {
              await deleteMutation.mutateAsync({
                orgId: organizationId,
                id: state.id,
              });
              table.clampPageAfterDelete(1);
            } catch (error) {
              reportNonTrpcError(error, "ai-gateway-virtual-models");
              throw error;
            } finally {
              await invalidateVirtualModels();
            }
          }}
        >
          {({ openDialog: openDeleteDialog }) => (
            <div className="flex h-full min-h-0 flex-col gap-3">
              <div className="min-h-0 flex-1">
                <GatewayVirtualModelsTable
                  data={toAsyncTableData(virtualModels, rows)}
                  search={table.search}
                  pagination={{
                    mode: "offset",
                    totalCount,
                    ...table.pagination,
                  }}
                  onCreateVirtualModel={() => openDialog({ mode: "create" })}
                  onEditVirtualModel={(row) =>
                    openDialog({ mode: "edit", virtualModel: row })
                  }
                  onDeleteVirtualModel={(row) =>
                    openDeleteDialog({ id: row.id, fullSlug: row.fullSlug })
                  }
                />
              </div>
            </div>
          )}
        </ConfirmationDialogController>
      )}
    </GatewayVirtualModelDialogController>
  );
}
