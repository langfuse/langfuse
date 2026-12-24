import { buildAgentSetupInstructions } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/SetupInstructions/fns/agentSetupInstructions/buildAgentSetupInstructions";
import { api } from "@/src/utils/api";

export function useAgentSetupInstructions(
  organizationId: string,
  apiKeyId?: string,
) {
  const clientSetup = api.aiGateway.getClientSetup.useQuery({
    orgId: organizationId,
    ...(apiKeyId ? { apiKeyId } : {}),
  });

  return {
    instructions: clientSetup.data
      ? buildAgentSetupInstructions({
          gatewayOrigin: new URL(clientSetup.data.gatewayBaseUrl).origin,
          providers: clientSetup.data.providers,
          apiProviders: clientSetup.data.apiProviders,
          mcpServers: clientSetup.data.mcpServers,
        })
      : undefined,
    isPending: clientSetup.isPending,
    isError: clientSetup.isError,
  };
}
