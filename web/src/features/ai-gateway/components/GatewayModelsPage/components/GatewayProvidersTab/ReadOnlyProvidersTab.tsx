import { useMemo } from "react";

import { Button as TextButton } from "@/src/components/design-system/Button/Button";
import { GATEWAY_MODELS_DOCS_URL } from "@/src/features/ai-gateway/constants/gatewayDocsUrls";
import { GatewayLoadError } from "@/src/features/ai-gateway/components/GatewayLoadError/GatewayLoadError";
import { getGatewayModelCounts } from "@/src/features/ai-gateway/components/GatewayModelsPage/fns/getGatewayModelCounts";
import { GatewayNoProvidersReadOnlyEmptyState } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayNoProvidersEmptyState/GatewayNoProvidersReadOnlyEmptyState";
import { buildGatewayModelsUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayModelsUrl";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { useGatewayModelCatalog } from "@/src/features/ai-gateway/hooks/useGatewayModelCatalog";
import { useGatewayModelConnections } from "@/src/features/ai-gateway/hooks/useGatewayModelConnections";
import { useGatewayPricedModels } from "@/src/features/ai-gateway/hooks/useGatewayPricedModels";
import { useGatewayViewerModelAccess } from "@/src/features/ai-gateway/hooks/useGatewayViewerModelAccess";
import { GatewayProviderCard } from "./components/GatewayProviderCard/GatewayProviderCard";
import { GatewayProviderCardGrid } from "./components/GatewayProviderCardGrid";
import { ProvidersTabSkeleton } from "./components/ProvidersTabSkeleton";

export type ReadOnlyProvidersTabProps = {
  organizationId: string;
};

/** Enabled providers without credentials or controls, for members who cannot manage the gateway. */
export function ReadOnlyProvidersTab({
  organizationId,
}: ReadOnlyProvidersTabProps) {
  const { connections, isError, refetch } =
    useGatewayModelConnections(organizationId);
  const catalog = useGatewayModelCatalog(organizationId, {
    enabled: connections !== undefined,
  });
  const viewerAccess = useGatewayViewerModelAccess(organizationId, {
    enabled: connections !== undefined,
  });
  const discoveredModels = useMemo(() => {
    const billedCostConnectionIds = new Set(
      (connections ?? [])
        .filter((connection) => providerReportsBilledCost(connection.provider))
        .map((connection) => connection.id),
    );
    return (catalog.results ?? []).flatMap((result) =>
      result.success && !billedCostConnectionIds.has(result.connectionId)
        ? result.models
        : [],
    );
  }, [catalog.results, connections]);
  const needsPricesForCount =
    (viewerAccess.patterns ?? []).some((policy) => policy.onlyPricedModels) &&
    discoveredModels.length > 0;
  const pricedModels = useGatewayPricedModels({
    organizationId,
    models: discoveredModels,
    enabled:
      connections !== undefined && !catalog.isPending && needsPricesForCount,
    silentErrorToast: true,
  });

  if (isError) return <GatewayLoadError kind="providers" onRetry={refetch} />;
  if (!connections) return <ProvidersTabSkeleton />;

  if (connections.length === 0) return <GatewayNoProvidersReadOnlyEmptyState />;

  const modelCounts = viewerAccess.isSuccess
    ? getGatewayModelCounts(
        catalog.results ?? [],
        connections,
        viewerAccess.patterns ?? null,
        pricedModels.pricedModels,
      )
    : {};

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground text-sm">
        The connections your organization routes gateway requests through.{" "}
        <TextButton
          variant="text"
          text="About gateway models"
          href={GATEWAY_MODELS_DOCS_URL}
        />
      </p>
      <GatewayProviderCardGrid>
        {connections.map((connection) => (
          <GatewayProviderCard
            key={connection.id}
            name={connection.name}
            provider={connection.provider}
            modelCount={
              catalog.isPending ||
              viewerAccess.isPending ||
              (needsPricesForCount && pricedModels.isPending)
                ? "loading"
                : modelCounts[connection.id]
            }
            modelsHref={buildGatewayModelsUrl(organizationId, connection.id)}
          />
        ))}
      </GatewayProviderCardGrid>
    </div>
  );
}
