import { type ReactNode } from "react";
import { Plus, RefreshCw } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { AddCustomModelDialogController } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/AddCustomModelDialogController/AddCustomModelDialogController";
import { GatewayConnectionModelsTable } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/GatewayConnectionModelsTable/GatewayConnectionModelsTable";
import type { useGatewayConnectionModels } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/hooks/useGatewayConnectionModels";
import { useGatewayModelAccess } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/hooks/useGatewayModelAccess";
import { isCustomOpenAiBaseUrl } from "@/src/features/ai-gateway/fns/isCustomOpenAiBaseUrl";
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
  const {
    connectionQuery,
    isRetrying,
    isSaving,
    removeCustomModel,
    retryDiscovery,
    setModelsEnabled,
  } = connectionModels;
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

  function handleRetryModelPrices() {
    modelPrices.refetch();
  }

  return (
    <AddCustomModelDialogController
      organizationId={organizationId}
      connectionId={connection.id}
      onRequestSetPrice={onSetModelPrice}
    >
      {({ openDialog: openAddCustomModelDialog }) => (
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
            customBaseUrl={isCustomOpenAiBaseUrl(
              connection.provider,
              connection.baseURL,
            )}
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
            toolbarActions={[
              {
                id: "addCustomModel",
                label: "Custom model",
                variant: "outline",
                icon: <Plus size="base" />,
                disabled: isSaving,
                onClick: openAddCustomModelDialog,
              },
              {
                id: "refreshModels",
                label: "Refresh",
                variant: "outline",
                icon: <RefreshCw size="base" />,
                title: "Refresh models for this connection",
                loading: isRetrying,
                disabled: !connectionQuery.data,
                onClick: retryDiscovery,
              },
            ]}
            onToggleModel={modelAccess.toggleModel}
            onRemoveCustomModel={removeCustomModel}
            onSetModelsEnabled={setModelsEnabled}
          />
        </>
      )}
    </AddCustomModelDialogController>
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
