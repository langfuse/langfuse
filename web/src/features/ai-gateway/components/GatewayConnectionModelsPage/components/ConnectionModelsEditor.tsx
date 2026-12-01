import { type ReactNode, useMemo } from "react";
import { Plus } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { AddCustomModelDialogController } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/AddCustomModelDialogController/AddCustomModelDialogController";
import { RefreshModelsButton } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/RefreshModelsButton/RefreshModelsButton";
import { GatewayConnectionModelsTable } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/GatewayConnectionModelsTable/GatewayConnectionModelsTable";
import type { useGatewayConnectionModels } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/hooks/useGatewayConnectionModels";
import { useGatewayModelAccess } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/hooks/useGatewayModelAccess";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { useGatewayModelPrices } from "@/src/features/ai-gateway/hooks/useGatewayModelPrices";
import type { GatewayModelPriceFilter } from "@/src/features/ai-gateway/types/gatewayModelPrice";
import type { GatewayConnection } from "@/src/features/ai-gateway/types/gatewayProvider";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";

type ConnectionModelsEditorProps = {
  organizationId: string;
  connection: GatewayConnection;
  models: string[];
  /** The formats of the models the provider's catalog reports them for. */
  modelApiFormats?: Readonly<Record<string, GatewayApiFormat[]>>;
  connectionModels: ReturnType<typeof useGatewayConnectionModels>;
  filters: ReactNode;
  priceFilter: GatewayModelPriceFilter;
  onPriceFilterChange: (filter: GatewayModelPriceFilter) => void;
  onSetModelPrice?: (modelId: string) => void;
};

/**
 * Mounted once the connection and its models are loaded, which seeds the
 * toggle store. Keyed by connection so another connection gets a fresh store.
 */
export function ConnectionModelsEditor({
  organizationId,
  connection,
  models,
  modelApiFormats,
  connectionModels,
  filters,
  priceFilter,
  onPriceFilterChange,
  onSetModelPrice,
}: ConnectionModelsEditorProps) {
  const { isSaving, removeCustomModel, setModelsEnabled } = connectionModels;
  const modelAccess = useGatewayModelAccess({
    organizationId,
    connectionId: connection.id,
    allowedModels: connection.allowedModels,
  });
  const isProviderReportedPricing = providerReportsBilledCost(
    connection.provider,
  );
  const modelPrices = useGatewayModelPrices({
    organizationId,
    models,
    enabled: !isProviderReportedPricing,
    silentErrorToast: true,
  });
  const tableModelPrices = isProviderReportedPricing
    ? ("provider-reported" as const)
    : getTableModelPrices(modelPrices);
  const toolbarActions = useMemo(
    () => (
      <>
        <AddCustomModelDialogController
          organizationId={organizationId}
          connectionId={connection.id}
          onRequestSetPrice={onSetModelPrice}
        >
          {({ openDialog }) => (
            <Button
              type="button"
              variant="outline"
              icon={Plus}
              text="Custom model"
              disabled={isSaving}
              onClick={openDialog}
            />
          )}
        </AddCustomModelDialogController>
        <RefreshModelsButton connectionModels={connectionModels} />
      </>
    ),
    [
      organizationId,
      connection.id,
      isSaving,
      connectionModels,
      onSetModelPrice,
    ],
  );

  function handleRetryModelPrices() {
    modelPrices.refetch();
  }

  return (
    <>
      {modelPrices.isError ? (
        <Banner
          variant="error"
          title="Model prices could not be loaded"
          actions={[{ text: "Retry", onClick: handleRetryModelPrices }]}
        >
          Model prices could not be loaded for this connection. Retry to see
          prices and filter unpriced models.
        </Banner>
      ) : null}
      <GatewayConnectionModelsTable
        connectionName={connection.name}
        provider={connection.provider}
        models={models}
        modelApiFormats={modelApiFormats}
        modelPrices={tableModelPrices}
        priceFilter={priceFilter}
        onPriceFilterChange={onPriceFilterChange}
        onSetModelPrice={onSetModelPrice}
        customModels={connection.customModels}
        modelAccessStore={modelAccess.store}
        isSaving={isSaving}
        filters={filters}
        toolbarActions={toolbarActions}
        onToggleModel={modelAccess.toggleModel}
        onRemoveCustomModel={removeCustomModel}
        onSetModelsEnabled={setModelsEnabled}
      />
    </>
  );
}

function getTableModelPrices(
  modelPrices: ReturnType<typeof useGatewayModelPrices>,
) {
  if (!modelPrices.canReadOrganizationModels || modelPrices.isError) {
    return undefined;
  }
  if (modelPrices.isPending || modelPrices.prices === undefined) {
    return "loading" as const;
  }
  return modelPrices.prices;
}
