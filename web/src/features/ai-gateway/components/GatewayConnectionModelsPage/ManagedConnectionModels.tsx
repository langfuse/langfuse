import type { ReactNode } from "react";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { ModelListingDeniedAlert } from "@/src/features/ai-gateway/components/ModelListingDeniedAlert/ModelListingDeniedAlert";
import { GatewayLoadError } from "@/src/features/ai-gateway/components/GatewayLoadError/GatewayLoadError";
import { ConnectionModelsSkeleton } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/ConnectionModelsSkeleton/ConnectionModelsSkeleton";
import { ConnectionModelsEditor } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/ConnectionModelsEditor";
import { RefreshModelsButton } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/RefreshModelsButton/RefreshModelsButton";
import { useGatewayConnectionModels } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/hooks/useGatewayConnectionModels";
import type { GatewayModelPriceFilter } from "@/src/features/ai-gateway/types/gatewayModelPrice";

export type ManagedConnectionModelsProps = {
  organizationId: string;
  connectionId: string;
  /** Rendered next to the search field, e.g. the provider filter. */
  filter: ReactNode;
  priceFilter: GatewayModelPriceFilter;
  onPriceFilterChange: (filter: GatewayModelPriceFilter) => void;
  onSetModelPrice?: (modelId: string) => void;
};

/** Model access for one provider connection, editable by gateway managers. */
export function ManagedConnectionModels({
  organizationId,
  connectionId,
  filter,
  priceFilter,
  onPriceFilterChange,
  onSetModelPrice,
}: ManagedConnectionModelsProps) {
  const connectionModels = useGatewayConnectionModels({
    organizationId,
    connectionId,
  });
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <ConnectionModelsContent
        organizationId={organizationId}
        connectionModels={connectionModels}
        filter={filter}
        priceFilter={priceFilter}
        onPriceFilterChange={onPriceFilterChange}
        onSetModelPrice={onSetModelPrice}
      />
    </div>
  );
}

type ConnectionModelsContentProps = {
  organizationId: string;
  connectionModels: ReturnType<typeof useGatewayConnectionModels>;
  /** Shown on the left, with the refresh button on the right, above the content until the table renders them in its toolbar. */
  filter: ReactNode;
  priceFilter: GatewayModelPriceFilter;
  onPriceFilterChange: (filter: GatewayModelPriceFilter) => void;
  onSetModelPrice?: (modelId: string) => void;
};

function ConnectionModelsContent({
  organizationId,
  connectionModels,
  filter,
  priceFilter,
  onPriceFilterChange,
  onSetModelPrice,
}: ConnectionModelsContentProps) {
  const { connectionQuery, modelsQuery, retryQueries } = connectionModels;
  const connection = connectionQuery.data;
  const refreshAction = (
    <RefreshModelsButton connectionModels={connectionModels} />
  );
  const filters = (
    <div className="flex items-center gap-2">
      {filter}
      <div className="ml-auto">{refreshAction}</div>
    </div>
  );

  if (!connection && connectionQuery.isError) {
    return (
      <>
        {filters}
        <GatewayLoadError kind="connection" onRetry={retryQueries} />
      </>
    );
  }
  if (!connection || modelsQuery.isPending) {
    return (
      <ConnectionModelsSkeleton filters={filter} actions={refreshAction} />
    );
  }
  if (modelsQuery.isError || !modelsQuery.data) {
    return (
      <>
        {filters}
        <GatewayLoadError kind="models" onRetry={retryQueries} />
      </>
    );
  }
  if (!modelsQuery.data.success) {
    return (
      <>
        {filters}
        <Banner variant="error" title="Models could not be loaded">
          The provider returned a model discovery error. Refresh the provider
          before changing model access.
        </Banner>
      </>
    );
  }

  return (
    <>
      {modelsQuery.data.modelListingDenied ? (
        <ModelListingDeniedAlert provider={connection.provider} />
      ) : null}
      <ConnectionModelsEditor
        key={`${organizationId}:${connection.id}`}
        organizationId={organizationId}
        connection={connection}
        models={modelsQuery.data.models}
        modelApiFormats={modelsQuery.data.modelApiFormats}
        connectionModels={connectionModels}
        filters={filter}
        priceFilter={priceFilter}
        onPriceFilterChange={onPriceFilterChange}
        onSetModelPrice={onSetModelPrice}
      />
    </>
  );
}
