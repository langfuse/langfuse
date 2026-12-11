import { GatewayMcpConnectPanel } from "@/src/features/ai-gateway/components/GatewayMcpConnectPanel/GatewayMcpConnectPanel";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { useCreateGatewayMcpKey } from "@/src/features/ai-gateway/hooks/useCreateGatewayMcpKey";

export type ConnectedGatewayMcpConnectPanelProps = {
  organizationId: string;
  serverName: string;
  gatewayBaseUrl: string;
  showFooterNote?: boolean;
};

export function ConnectedGatewayMcpConnectPanel({
  organizationId,
  serverName,
  gatewayBaseUrl,
  showFooterNote = true,
}: ConnectedGatewayMcpConnectPanelProps) {
  const { canCreateKey, createdKey, isCreatingKey, createKeyError, createKey } =
    useCreateGatewayMcpKey(organizationId);

  return (
    <GatewayMcpConnectPanel
      serverName={serverName}
      endpointUrl={buildGatewayMcpEndpointUrl(gatewayBaseUrl, serverName)}
      manageApiKeysHref={buildGatewayPagePath(
        organizationId,
        GATEWAY_PAGE_SLUGS.apiKeys,
      )}
      canCreateKey={canCreateKey}
      createdKey={createdKey}
      isCreatingKey={isCreatingKey}
      createKeyError={createKeyError}
      showFooterNote={showFooterNote}
      onCreateKey={createKey}
    />
  );
}
