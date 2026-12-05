import { type ReactNode, useState } from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import {
  AddCustomModelDialog,
  type CustomModelPriceStatus,
} from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/AddCustomModelDialogController/components/AddCustomModelDialog/AddCustomModelDialog";
import { useGatewayConnectionModels } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/hooks/useGatewayConnectionModels";
import { useAllGatewayConnections } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayModelsTab/hooks/useAllGatewayConnections";
import { useSelectGatewayConnection } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayModelsTab/hooks/useSelectGatewayConnection";
import { getGatewayModelPrice } from "@/src/features/ai-gateway/fns/getGatewayModelPrice";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { useGatewayModelPrices } from "@/src/features/ai-gateway/hooks/useGatewayModelPrices";
import type { GatewayModelPrices } from "@/src/features/ai-gateway/types/gatewayModelPrice";
import { useDebounce } from "@/src/hooks/useDebounce";

const PRICE_CHECK_DEBOUNCE_MS = 250;

export type AddCustomModelDialogControllerProps = {
  organizationId: string;
  /** The connection the dialog starts on; any other connection can be picked. */
  connectionId: string;
  /** Opens the organization model price dialog after adding an unpriced custom model. */
  onRequestSetPrice?: (modelId: string) => void;
  children: (control: { openDialog: () => void }) => ReactNode;
};

export function AddCustomModelDialogController({
  children,
  ...dialogProps
}: AddCustomModelDialogControllerProps) {
  return (
    <DialogController
      renderDialog={({ closeDialog }) => (
        <ConnectedAddCustomModelDialog {...dialogProps} onAdded={closeDialog} />
      )}
    >
      {children}
    </DialogController>
  );
}

function ConnectedAddCustomModelDialog({
  organizationId,
  connectionId: initialConnectionId,
  onRequestSetPrice,
  onAdded,
}: Omit<AddCustomModelDialogControllerProps, "children"> & {
  onAdded: () => void;
}) {
  const [connectionId, setConnectionId] = useState(initialConnectionId);
  const [modelId, setModelId] = useState("");
  const [checkedModel, setCheckedModel] = useState("");
  const { connections } = useAllGatewayConnections(organizationId);
  const selectConnection = useSelectGatewayConnection(organizationId);
  const {
    modelsQuery,
    isAddingCustomModel,
    isTestingModel,
    addCustomModel,
    testModel,
  } = useGatewayConnectionModels({ organizationId, connectionId });

  const selectedConnection = connections?.find(({ id }) => id === connectionId);
  const isProviderReportedPricing =
    selectedConnection !== undefined &&
    providerReportsBilledCost(selectedConnection.provider);
  const debouncedCheckModel = useDebounce(
    (nextModel: string) => setCheckedModel(nextModel),
    PRICE_CHECK_DEBOUNCE_MS,
    false,
  );
  const modelPrices = useGatewayModelPrices({
    organizationId,
    models: checkedModel ? [checkedModel] : [],
    enabled: checkedModel.length > 0 && !isProviderReportedPricing,
  });

  function handleModelIdChange(nextValue: string) {
    setModelId(nextValue);
    const trimmed = nextValue.trim();
    if (trimmed.length === 0) {
      debouncedCheckModel.cancel();
      setCheckedModel("");
      return;
    }
    debouncedCheckModel(trimmed);
  }

  function handleAdded({
    model,
    setPrice,
  }: {
    model: string;
    setPrice: boolean;
  }) {
    onAdded();
    // Show the connection the model was added to.
    if (connectionId !== initialConnectionId) selectConnection(connectionId);
    if (setPrice) onRequestSetPrice?.(model);
  }

  const trimmedModel = modelId.trim();
  const modelPriceStatus = isProviderReportedPricing
    ? ("unknown" as const)
    : getCustomModelPriceStatus({
        trimmedModel,
        checkedModel,
        isPending: modelPrices.isPending,
        prices: modelPrices.prices,
      });

  return (
    <AddCustomModelDialog
      connections={connections ?? []}
      connectionId={connectionId}
      onConnectionChange={setConnectionId}
      modelId={modelId}
      onModelIdChange={handleModelIdChange}
      existingModels={
        modelsQuery.data?.success ? modelsQuery.data.models : undefined
      }
      existingModelsFailed={
        modelsQuery.isError || modelsQuery.data?.success === false
      }
      modelPriceStatus={modelPriceStatus}
      canSetPrice={onRequestSetPrice !== undefined}
      isAdding={isAddingCustomModel}
      isTesting={isTestingModel}
      onAdd={addCustomModel}
      onAdded={handleAdded}
      onTest={testModel}
    />
  );
}

function getCustomModelPriceStatus(params: {
  trimmedModel: string;
  checkedModel: string;
  isPending: boolean;
  prices: GatewayModelPrices | undefined;
}): CustomModelPriceStatus {
  if (
    params.trimmedModel.length === 0 ||
    params.trimmedModel !== params.checkedModel ||
    params.isPending ||
    params.prices === undefined
  ) {
    return "unknown";
  }
  return getGatewayModelPrice(params.prices, params.trimmedModel) !== undefined
    ? "priced"
    : "missing";
}
