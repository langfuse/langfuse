import { ConnectedGatewayNotSetUpNotice } from "@/src/features/ai-gateway/components/GatewayNotSetUpNotice/ConnectedGatewayNotSetUpNotice";
import { GATEWAY_MODELS_TABS } from "@/src/features/ai-gateway/constants/gatewayModelsTabs";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { GatewayModelAccessPoliciesTab } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayModelAccessPoliciesTab/GatewayModelAccessPoliciesTab";
import { GatewayRateLimitsTab } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayRateLimitsTab/GatewayRateLimitsTab";
import { GatewayVirtualModelsTab } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayVirtualModelsTab/GatewayVirtualModelsTab";
import { ManagedModelsTab } from "./components/GatewayModelsTab/ManagedModelsTab";
import { ReadOnlyModelsTab } from "./components/GatewayModelsTab/ReadOnlyModelsTab";
import { ManagedProvidersTab } from "./components/GatewayProvidersTab/ManagedProvidersTab";
import { ReadOnlyProvidersTab } from "./components/GatewayProvidersTab/ReadOnlyProvidersTab";
import { useGatewayModelsPageState } from "./hooks/useGatewayModelsPageState";

export type GatewayModelsPageProps = {
  organizationId: string;
};

/** Providers and their models; members who cannot manage the gateway get a read-only view. */
export function GatewayModelsPage({ organizationId }: GatewayModelsPageProps) {
  const { canManageGateway, isIngestionConfigured, isSetupStatusPending } =
    useGatewaySettingsAccess(organizationId);

  if (isSetupStatusPending) return <ModelsPageSkeleton />;
  if (canManageGateway) {
    return <ManagedModelsPage organizationId={organizationId} />;
  }
  // Managers are sent to the setup guide by the page route instead.
  if (isIngestionConfigured === false)
    return <ConnectedGatewayNotSetUpNotice />;
  return <ReadOnlyModelsPage organizationId={organizationId} />;
}

function ManagedModelsPage({ organizationId }: { organizationId: string }) {
  const { activeTab, connectionId, priceFilter } = useGatewayModelsPageState();

  if (activeTab === GATEWAY_MODELS_TABS.models) {
    return (
      <ManagedModelsTab
        organizationId={organizationId}
        connectionId={connectionId}
        priceFilter={priceFilter}
      />
    );
  }
  if (activeTab === GATEWAY_MODELS_TABS.virtualModels) {
    return <GatewayVirtualModelsTab organizationId={organizationId} />;
  }
  if (activeTab === GATEWAY_MODELS_TABS.policies) {
    return <GatewayModelAccessPoliciesTab organizationId={organizationId} />;
  }
  if (activeTab === GATEWAY_MODELS_TABS.rateLimits) {
    return <GatewayRateLimitsTab organizationId={organizationId} />;
  }
  return <ManagedProvidersTab organizationId={organizationId} />;
}

function ReadOnlyModelsPage({ organizationId }: { organizationId: string }) {
  const { activeTab, connectionId } = useGatewayModelsPageState();

  return activeTab === GATEWAY_MODELS_TABS.models ? (
    <ReadOnlyModelsTab
      organizationId={organizationId}
      connectionId={connectionId}
    />
  ) : (
    <ReadOnlyProvidersTab organizationId={organizationId} />
  );
}

function ModelsPageSkeleton() {
  return (
    <div className="flex flex-col gap-4" data-testid="gateway-models-loading">
      <div className="bg-skeleton h-7 w-48 rounded-md" />
      <div className="bg-skeleton h-48 w-full rounded-md" />
    </div>
  );
}
