import { useMemo, type ReactNode } from "react";
import { Plus, RefreshCw } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { AddCustomModelDialogController } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/AddCustomModelDialogController/AddCustomModelDialogController";
import { GatewayConnectionModelsTable } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/GatewayConnectionModelsTable/GatewayConnectionModelsTable";
import type { useGatewayConnectionModels } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/hooks/useGatewayConnectionModels";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
import { getGatewayModelPrice } from "@/src/features/ai-gateway/fns/getGatewayModelPrice";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { useGatewayModelPrices } from "@/src/features/ai-gateway/hooks/useGatewayModelPrices";
import { useGatewayOrgModelAccess } from "@/src/features/ai-gateway/hooks/useGatewayOrgModelAccess";
import { useGatewayPricedModels } from "@/src/features/ai-gateway/hooks/useGatewayPricedModels";
import { useGatewayViewerModelAccess } from "@/src/features/ai-gateway/hooks/useGatewayViewerModelAccess";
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
  const viewerAccess = useGatewayViewerModelAccess(organizationId);
  const orgAccess = useGatewayOrgModelAccess(organizationId);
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

  const viewerNeedsPrice = Boolean(
    !isProviderReportedPricing &&
    viewerAccess.patterns?.some((policy) => policy.onlyPricedModels),
  );
  const orgNeedsPrice = Boolean(
    !isProviderReportedPricing &&
    orgAccess.patterns?.some((policy) => policy.onlyPricedModels),
  );
  const fallbackPricedModels = useGatewayPricedModels({
    organizationId,
    models,
    enabled:
      !isProviderReportedPricing &&
      !modelPrices.canReadOrganizationModels &&
      (viewerNeedsPrice || orgNeedsPrice) &&
      models.length > 0,
    silentErrorToast: true,
  });

  const pricingReady = modelPrices.canReadOrganizationModels
    ? modelPrices.prices !== undefined
    : fallbackPricedModels.pricedModels !== undefined;

  const availableModels = useMemo(() => {
    const matchesModel = viewerAccess.matchesModel;
    if (!matchesModel) return undefined;
    if (viewerNeedsPrice && !pricingReady) return undefined;
    return new Set(
      models.filter((model) => {
        const isPriced =
          isProviderReportedPricing ||
          (modelPrices.canReadOrganizationModels
            ? modelPrices.prices !== undefined &&
              getGatewayModelPrice(modelPrices.prices, model) !== undefined
            : (fallbackPricedModels.pricedModels?.has(model) ?? false));
        return matchesModel(formatGatewayModelSlug(connection.name, model), {
          isPriced,
        });
      }),
    );
  }, [
    connection.name,
    fallbackPricedModels.pricedModels,
    isProviderReportedPricing,
    modelPrices.canReadOrganizationModels,
    modelPrices.prices,
    models,
    pricingReady,
    viewerAccess.matchesModel,
    viewerNeedsPrice,
  ]);

  const orgReachableModels = useMemo(() => {
    const matchesModel = orgAccess.matchesModel;
    if (!matchesModel) return undefined;
    if (orgNeedsPrice && !pricingReady) return undefined;
    return new Set(
      models.filter((model) => {
        const isPriced =
          isProviderReportedPricing ||
          (modelPrices.canReadOrganizationModels
            ? modelPrices.prices !== undefined &&
              getGatewayModelPrice(modelPrices.prices, model) !== undefined
            : (fallbackPricedModels.pricedModels?.has(model) ?? false));
        return matchesModel(formatGatewayModelSlug(connection.name, model), {
          isPriced,
        });
      }),
    );
  }, [
    connection.name,
    fallbackPricedModels.pricedModels,
    isProviderReportedPricing,
    modelPrices.canReadOrganizationModels,
    modelPrices.prices,
    models,
    orgAccess.matchesModel,
    orgNeedsPrice,
    pricingReady,
  ]);

  const isAvailabilityLoading =
    viewerAccess.isPending ||
    (viewerNeedsPrice &&
      (modelPrices.canReadOrganizationModels
        ? modelPrices.isPending
        : fallbackPricedModels.isPending));

  function handleRetryModelPrices() {
    modelPrices.refetch();
  }

  function handleRetryAccess() {
    viewerAccess.refetch();
    orgAccess.refetch();
  }

  return (
    <AddCustomModelDialogController
      organizationId={organizationId}
      connectionId={connection.id}
      onRequestSetPrice={onSetModelPrice}
    >
      {({ openDialog: openAddCustomModelDialog }) => (
        <>
          {viewerAccess.isError || orgAccess.isError ? (
            <Banner
              variant="error"
              title="Model access policies could not be loaded"
              actions={[{ text: "Retry", onClick: handleRetryAccess }]}
            >
              Retry to load which models are available under your access
              policies.
            </Banner>
          ) : null}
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
            availableModels={
              isAvailabilityLoading
                ? "loading"
                : (availableModels ?? "unavailable")
            }
            orgReachableModels={orgReachableModels}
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
