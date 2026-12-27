import { useCallback, useRef } from "react";
import { useRouter } from "next/router";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { ManagedConnectionModels } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/ManagedConnectionModels";
import { GatewayNoProvidersEmptyState } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayNoProvidersEmptyState/GatewayNoProvidersEmptyState";
import { GatewayLoadError } from "@/src/features/ai-gateway/components/GatewayLoadError/GatewayLoadError";
import { ProviderDialogController } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/ProviderDialogController";
import { ConnectionModelsSkeleton } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/ConnectionModelsSkeleton/ConnectionModelsSkeleton";
import {
  GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION,
  GATEWAY_VIRTUAL_MODELS_FILTER_VALUE,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { buildGatewayModelsUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayModelsUrl";
import { useGatewayModelCatalog } from "@/src/features/ai-gateway/hooks/useGatewayModelCatalog";
import { useGatewayViewerModelAccess } from "@/src/features/ai-gateway/hooks/useGatewayViewerModelAccess";
import type { GatewayModelPriceFilter } from "@/src/features/ai-gateway/types/gatewayModelPrice";
import { useCanEditModels } from "@/src/features/models/modelOwner";
import { UpsertModelFormDialogContent } from "@/src/features/models/components/UpsertModelFormDialog/UpsertModelFormDialogContent";
import { api } from "@/src/utils/api";
import { ConnectionFilter } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayModelsTab/components/ConnectionFilter/ConnectionFilter";
import { VirtualModelsReadOnlyTable } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayModelsTab/components/VirtualModelsReadOnlyTable/VirtualModelsReadOnlyTable";
import { useAllGatewayConnections } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayModelsTab/hooks/useAllGatewayConnections";
import { useSelectGatewayConnection } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayModelsTab/hooks/useSelectGatewayConnection";

export type ManagedModelsTabProps = {
  organizationId: string;
  connectionId: string | undefined;
  priceFilter: GatewayModelPriceFilter;
};

/** Editable model access for one provider connection at a time. */
export function ManagedModelsTab({
  organizationId,
  connectionId,
  priceFilter,
}: ManagedModelsTabProps) {
  const router = useRouter();
  const utils = api.useUtils();
  const priceDialogCloseGuard = useRef<(() => boolean) | null>(() => true);
  const { connections, isError, refetch } =
    useAllGatewayConnections(organizationId);
  const virtualModelsQuery = api.aiGateway.virtualModels.list.useQuery({
    orgId: organizationId,
    page: 0,
    limit: GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION,
  });
  const virtualModels = virtualModelsQuery.data?.virtualModels ?? [];
  const showVirtualModels = virtualModels.length > 0;
  const isVirtualModelsSelected =
    showVirtualModels && connectionId === GATEWAY_VIRTUAL_MODELS_FILTER_VALUE;
  const catalog = useGatewayModelCatalog(organizationId, {
    enabled: isVirtualModelsSelected,
  });
  const viewerAccess = useGatewayViewerModelAccess(organizationId, {
    enabled: isVirtualModelsSelected,
  });
  const selectConnection = useSelectGatewayConnection(organizationId);
  const canEditOrganizationModels = useCanEditModels({
    scope: "organization",
    organizationId,
  });

  const selectedId = isVirtualModelsSelected
    ? GATEWAY_VIRTUAL_MODELS_FILTER_VALUE
    : (connections?.find(({ id }) => id === connectionId) ?? connections?.[0])
        ?.id;

  const handlePriceFilterChange = useCallback(
    (nextFilter: GatewayModelPriceFilter) => {
      router.replace(
        buildGatewayModelsUrl(organizationId, selectedId, {
          priceFilter: nextFilter,
        }),
        undefined,
        { shallow: true },
      );
    },
    [organizationId, router, selectedId],
  );

  const handlePriceCreated = useCallback(() => {
    utils.aiGateway.getModelPrices.invalidate({ orgId: organizationId });
    utils.aiGateway.modelAccessPolicies.getPricedModels.invalidate({
      orgId: organizationId,
    });
  }, [organizationId, utils]);

  const handlePriceDialogBeforeClose = useCallback(
    () => priceDialogCloseGuard.current?.() ?? true,
    [],
  );

  if (isError) {
    return <GatewayLoadError kind="providers" onRetry={refetch} />;
  }
  if (
    !connections ||
    (connectionId === GATEWAY_VIRTUAL_MODELS_FILTER_VALUE &&
      virtualModelsQuery.isPending) ||
    (isVirtualModelsSelected && viewerAccess.isPending)
  ) {
    return <ConnectionModelsSkeleton />;
  }

  return (
    <ProviderDialogController
      organizationId={organizationId}
      surface="models_page"
    >
      {({ openAddDialog, openAddDialogFor }) => {
        if (!selectedId) {
          return (
            <GatewayNoProvidersEmptyState
              onAddProvider={openAddDialog}
              onConnectProvider={openAddDialogFor}
            />
          );
        }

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
                    viewerAccess.patterns?.some(
                      (policy) => policy.onlyPricedModels,
                    ),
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

        return (
          <DialogController<string>
            onBeforeClose={handlePriceDialogBeforeClose}
            renderDialog={({ state: modelName, closeDialog }) => (
              <UpsertModelFormDialogContent
                owner={{ scope: "organization", organizationId }}
                action="create"
                prefilledModelData={{ modelName }}
                onCreated={handlePriceCreated}
                closeDialog={closeDialog}
                closeGuardRef={priceDialogCloseGuard}
              />
            )}
          >
            {({ openDialog: openSetPriceDialog }) => (
              <ManagedConnectionModels
                key={selectedId}
                organizationId={organizationId}
                connectionId={selectedId}
                priceFilter={priceFilter}
                onPriceFilterChange={handlePriceFilterChange}
                onSetModelPrice={
                  canEditOrganizationModels ? openSetPriceDialog : undefined
                }
                filter={
                  <ConnectionFilter
                    connections={connections}
                    value={selectedId}
                    onChange={selectConnection}
                    showVirtualModels={showVirtualModels}
                  />
                }
              />
            )}
          </DialogController>
        );
      }}
    </ProviderDialogController>
  );
}
