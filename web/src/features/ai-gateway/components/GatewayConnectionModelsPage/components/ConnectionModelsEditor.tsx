import { useMemo, type ReactNode } from "react";
import { Plus, RefreshCw } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { AddCustomModelDialogController } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/AddCustomModelDialogController/AddCustomModelDialogController";
import { GatewayConnectionModelsTable } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/GatewayConnectionModelsTable/GatewayConnectionModelsTable";
import type { useGatewayConnectionModels } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/hooks/useGatewayConnectionModels";
import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { useGatewayModelPrices } from "@/src/features/ai-gateway/hooks/useGatewayModelPrices";
import type { GatewayModelPriceFilter } from "@/src/features/ai-gateway/types/gatewayModelPrice";
import type { GatewayConnection } from "@/src/features/ai-gateway/types/gatewayProvider";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";
import { api } from "@/src/utils/api";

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
  } = connectionModels;
  const viewerPolicies =
    api.aiGateway.modelAccessPolicies.getEffectiveForViewer.useQuery({
      orgId: organizationId,
    });
  const availableModels = useMemo(() => {
    const matchesPolicies = compileGatewayModelAccessPolicies(
      viewerPolicies.data ?? null,
    );
    return new Set(
      models.filter((model) =>
        matchesPolicies(formatGatewayModelSlug(connection.name, model)),
      ),
    );
  }, [connection.name, models, viewerPolicies.data]);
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
            models={models}
            modelApiFormats={modelApiFormats}
            modelPrices={tableModelPrices}
            priceFilter={priceFilter}
            onPriceFilterChange={onPriceFilterChange}
            onSetModelPrice={onSetModelPrice}
            customModels={connection.customModels}
            availableModels={availableModels}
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
            onRemoveCustomModel={removeCustomModel}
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
