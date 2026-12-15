import type { ReactNode } from "react";

import { ConnectionModelsSkeleton } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/ConnectionModelsSkeleton/ConnectionModelsSkeleton";
import { GatewayConnectionModelsReadOnlyTable } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/GatewayConnectionModelsReadOnlyTable/GatewayConnectionModelsReadOnlyTable";
import { GatewayLoadError } from "@/src/features/ai-gateway/components/GatewayLoadError/GatewayLoadError";
import { GatewayNoProvidersReadOnlyEmptyState } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayNoProvidersEmptyState/GatewayNoProvidersReadOnlyEmptyState";
import {
  GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION,
  GATEWAY_VIRTUAL_MODELS_FILTER_VALUE,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { useGatewayModelCatalog } from "@/src/features/ai-gateway/hooks/useGatewayModelCatalog";
import { useGatewayModelConnections } from "@/src/features/ai-gateway/hooks/useGatewayModelConnections";
import { useGatewayPricedModels } from "@/src/features/ai-gateway/hooks/useGatewayPricedModels";
import { useGatewayViewerModelAccess } from "@/src/features/ai-gateway/hooks/useGatewayViewerModelAccess";
import { api, type RouterOutputs } from "@/src/utils/api";
import { ConnectionFilter } from "./components/ConnectionFilter/ConnectionFilter";
import { VirtualModelsReadOnlyTable } from "./components/VirtualModelsReadOnlyTable/VirtualModelsReadOnlyTable";
import { useSelectGatewayConnection } from "./hooks/useSelectGatewayConnection";

export type ReadOnlyModelsTabProps = {
  organizationId: string;
  connectionId: string | undefined;
};

/** A provider's models and their availability for members who cannot manage the gateway. */
export function ReadOnlyModelsTab({
  organizationId,
  connectionId,
}: ReadOnlyModelsTabProps) {
  const { connections, isError, refetch } =
    useGatewayModelConnections(organizationId);
  const virtualModelsQuery = api.aiGateway.virtualModels.list.useQuery(
    {
      orgId: organizationId,
      page: 0,
      limit: GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION,
    },
    { enabled: connections !== undefined },
  );
  const catalog = useGatewayModelCatalog(organizationId, {
    enabled: connections !== undefined,
  });
  const viewerAccess = useGatewayViewerModelAccess(organizationId, {
    enabled: connections !== undefined,
  });
  const selectConnection = useSelectGatewayConnection(organizationId);

  if (isError) {
    return <GatewayLoadError kind="providers" onRetry={refetch} />;
  }
  if (
    !connections ||
    (connectionId === GATEWAY_VIRTUAL_MODELS_FILTER_VALUE &&
      (virtualModelsQuery.isPending || viewerAccess.isPending))
  ) {
    return <ConnectionModelsSkeleton />;
  }

  const virtualModels = virtualModelsQuery.data?.virtualModels ?? [];
  const showVirtualModels = virtualModels.length > 0;
  const isVirtualModelsSelected =
    showVirtualModels && connectionId === GATEWAY_VIRTUAL_MODELS_FILTER_VALUE;

  if (isVirtualModelsSelected) {
    return (
      <div className="flex h-full min-h-0 flex-col gap-3">
        <div className="min-h-0 flex-1">
          <VirtualModelsReadOnlyTable
            organizationId={organizationId}
            virtualModels={virtualModels}
            catalogResults={catalog.results}
            matchesModel={viewerAccess.matchesModel}
            needsPricing={Boolean(
              viewerAccess.patterns?.some((policy) => policy.onlyPricedModels),
            )}
            filters={
              <ConnectionFilter
                connections={connections}
                value={GATEWAY_VIRTUAL_MODELS_FILTER_VALUE}
                onChange={selectConnection}
                showVirtualModels
              />
            }
          />
        </div>
      </div>
    );
  }

  const connection =
    connections.find(({ id }) => id === connectionId) ?? connections[0];
  if (!connection) return <GatewayNoProvidersReadOnlyEmptyState />;

  const handleRetry = () => {
    catalog.refetch();
    viewerAccess.refetch();
  };

  const needsPricing = Boolean(
    !providerReportsBilledCost(connection.provider) &&
    viewerAccess.patterns?.some((policy) => policy.onlyPricedModels),
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <ReadOnlyConnectionModels
        organizationId={organizationId}
        filters={
          <ConnectionFilter
            connections={connections}
            value={connection.id}
            onChange={selectConnection}
            showVirtualModels={showVirtualModels}
          />
        }
        connection={connection}
        results={catalog.results}
        matchesModel={viewerAccess.matchesModel}
        needsPricing={needsPricing}
        isAccessError={viewerAccess.isError}
        isPending={catalog.isPending || viewerAccess.isPending}
        onRetry={handleRetry}
      />
    </div>
  );
}

type ModelConnection =
  RouterOutputs["aiGateway"]["listModelConnections"][number];

function ReadOnlyConnectionModels({
  organizationId,
  filters,
  connection,
  results,
  matchesModel,
  needsPricing,
  isAccessError,
  isPending,
  onRetry,
}: {
  organizationId: string;
  /** Shown above the content until the table, which renders them in its toolbar, is ready. */
  filters: ReactNode;
  connection: ModelConnection;
  results: RouterOutputs["aiGateway"]["refreshModels"] | undefined;
  matchesModel:
    | ((slug: string, options?: { isPriced?: boolean }) => boolean)
    | undefined;
  needsPricing: boolean;
  isAccessError: boolean;
  isPending: boolean;
  onRetry: () => void;
}) {
  const result = results?.find(
    ({ connectionId }) => connectionId === connection.id,
  );
  const models = result?.success ? result.models : [];
  const pricedModels = useGatewayPricedModels({
    organizationId,
    models,
    enabled: needsPricing && !isPending && models.length > 0,
    silentErrorToast: true,
  });

  if (isPending || (needsPricing && pricedModels.isPending)) {
    return <ConnectionModelsSkeleton filters={filters} />;
  }

  if (
    isAccessError ||
    !matchesModel ||
    !result?.success ||
    result.catalogUnavailable ||
    (needsPricing && pricedModels.isError)
  ) {
    return (
      <>
        {filters}
        <GatewayLoadError
          kind="models"
          onRetry={() => {
            onRetry();
            if (needsPricing) pricedModels.refetch();
          }}
        />
      </>
    );
  }

  const reportsBilledCost = providerReportsBilledCost(connection.provider);

  return (
    <GatewayConnectionModelsReadOnlyTable
      filters={filters}
      connectionName={connection.name}
      provider={connection.provider}
      models={result.models}
      modelApiFormats={result.modelApiFormats}
      enabledModels={
        new Set(
          result.models.filter((model) => {
            const isPriced =
              reportsBilledCost ||
              (pricedModels.pricedModels?.has(model) ?? false);
            return matchesModel(
              formatGatewayModelSlug(connection.name, model),
              needsPricing ? { isPriced } : undefined,
            );
          }),
        )
      }
    />
  );
}
