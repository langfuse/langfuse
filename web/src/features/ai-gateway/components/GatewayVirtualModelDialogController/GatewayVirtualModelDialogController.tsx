import { type ReactNode, useMemo } from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import {
  GatewayVirtualModelFormDialog,
  type GatewayVirtualModelFormValues,
} from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/GatewayVirtualModelFormDialog";
import type { VirtualModelSelectableOption } from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/components/VirtualModelStepCard/VirtualModelStepCard";
import { getVirtualModelTargetApiFormats } from "@/src/features/ai-gateway/fns/virtualModels/getVirtualModelTargetApiFormats";
import { useGatewayModelCatalog } from "@/src/features/ai-gateway/hooks/useGatewayModelCatalog";
import { useInvalidateGatewayVirtualModels } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayVirtualModels";
import type { GatewayVirtualModelRow } from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

export type VirtualModelDialogState =
  | { mode: "create" }
  | { mode: "edit"; virtualModel: GatewayVirtualModelRow };

export type GatewayVirtualModelDialogControllerProps = {
  organizationId: string;
  children: (control: {
    openDialog: (state: VirtualModelDialogState) => void;
  }) => ReactNode;
};

const EMPTY_CREATE_VALUES: GatewayVirtualModelFormValues = {
  slug: "",
  steps: [
    {
      strategy: "weighted",
      targets: [{ connectionId: "", model: "", weight: 100 }],
    },
  ],
};

export function GatewayVirtualModelDialogController({
  organizationId,
  children,
}: GatewayVirtualModelDialogControllerProps) {
  const invalidateVirtualModels =
    useInvalidateGatewayVirtualModels(organizationId);
  const createMutation = api.aiGateway.virtualModels.create.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-virtual-models"),
  });
  const updateMutation = api.aiGateway.virtualModels.update.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-virtual-models"),
  });

  const isPending = createMutation.isPending || updateMutation.isPending;

  const resetMutations = () => {
    if (createMutation.status !== "idle") createMutation.reset();
    if (updateMutation.status !== "idle") updateMutation.reset();
  };

  return (
    <DialogController<VirtualModelDialogState>
      onBeforeClose={() => !isPending}
      onDismiss={resetMutations}
      renderDialog={({ state, isOpen, closeDialog }) => (
        <ConnectedVirtualModelFormDialog
          organizationId={organizationId}
          state={state}
          isOpen={isOpen}
          isSubmitting={isPending}
          errorMessage={
            createMutation.error?.message ??
            updateMutation.error?.message ??
            null
          }
          onSubmit={async (values) => {
            try {
              if (state.mode === "create") {
                await createMutation.mutateAsync({
                  orgId: organizationId,
                  slug: values.slug,
                  steps: values.steps,
                  ...(values.config ? { config: values.config } : {}),
                });
              } else {
                await updateMutation.mutateAsync({
                  orgId: organizationId,
                  id: state.virtualModel.id,
                  slug: values.slug,
                  steps: values.steps,
                  ...(values.config ? { config: values.config } : {}),
                });
              }
              closeDialog();
            } catch (error) {
              reportNonTrpcError(error, "ai-gateway-virtual-models");
            } finally {
              await invalidateVirtualModels();
            }
          }}
        />
      )}
    >
      {({ openDialog }) => children({ openDialog })}
    </DialogController>
  );
}

function ConnectedVirtualModelFormDialog({
  organizationId,
  state,
  isOpen,
  isSubmitting,
  errorMessage,
  onSubmit,
}: {
  organizationId: string;
  state: VirtualModelDialogState;
  isOpen: boolean;
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmit: (values: GatewayVirtualModelFormValues) => void;
}) {
  const connections = api.aiGateway.listModelConnections.useQuery(
    { orgId: organizationId },
    { enabled: isOpen },
  );
  const catalog = useGatewayModelCatalog(organizationId, {
    enabled: isOpen && connections.isSuccess,
  });

  const modelOptions = useMemo<VirtualModelSelectableOption[]>(() => {
    if (!connections.data || !catalog.results) return [];
    const resultsByConnection = new Map(
      catalog.results.map((result) => [result.connectionId, result]),
    );
    const options: VirtualModelSelectableOption[] = [];
    for (const connection of connections.data) {
      const result = resultsByConnection.get(connection.id);
      if (!result?.success) continue;
      for (const model of result.models) {
        options.push({
          connectionId: connection.id,
          connectionName: connection.name,
          provider: connection.provider,
          model,
          apiFormats: getVirtualModelTargetApiFormats(
            connection.provider,
            model,
            result.modelApiFormats?.[model],
          ),
        });
      }
    }
    return options;
  }, [connections.data, catalog.results]);

  const initialValues: GatewayVirtualModelFormValues =
    state.mode === "create"
      ? EMPTY_CREATE_VALUES
      : {
          slug: state.virtualModel.slug,
          ...(state.virtualModel.config
            ? { config: state.virtualModel.config }
            : {}),
          steps: state.virtualModel.steps.map((step) => ({
            strategy: step.strategy,
            targets: step.targets.map((target) => ({
              connectionId: target.connectionId,
              model: target.model,
              weight: target.weight,
              ...(target.config ? { config: target.config } : {}),
            })),
          })),
        };

  return (
    <GatewayVirtualModelFormDialog
      mode={state.mode}
      initialValues={initialValues}
      modelOptions={modelOptions}
      isSubmitting={isSubmitting}
      errorMessage={errorMessage}
      onSubmit={onSubmit}
    />
  );
}
