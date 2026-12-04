import { useCallback, useRef } from "react";
import { useRouter } from "next/router";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { ManagedConnectionModels } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/ManagedConnectionModels";
import { GatewayNoProvidersEmptyState } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayNoProvidersEmptyState/GatewayNoProvidersEmptyState";
import { GatewayLoadError } from "@/src/features/ai-gateway/components/GatewayLoadError/GatewayLoadError";
import { ProviderDialogController } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/ProviderDialogController";
import { ConnectionModelsSkeleton } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/ConnectionModelsSkeleton/ConnectionModelsSkeleton";
import { buildGatewayModelsUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayModelsUrl";
import type { GatewayModelPriceFilter } from "@/src/features/ai-gateway/types/gatewayModelPrice";
import { useCanEditModels } from "@/src/features/models/modelOwner";
import { UpsertModelFormDialogContent } from "@/src/features/models/components/UpsertModelFormDialog/UpsertModelFormDialogContent";
import { api } from "@/src/utils/api";
import { ConnectionFilter } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayModelsTab/components/ConnectionFilter/ConnectionFilter";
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
  const selectConnection = useSelectGatewayConnection(organizationId);
  const canEditOrganizationModels = useCanEditModels({
    scope: "organization",
    organizationId,
  });

  const selectedId = (
    connections?.find(({ id }) => id === connectionId) ?? connections?.[0]
  )?.id;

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
  if (!connections) return <ConnectionModelsSkeleton />;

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
