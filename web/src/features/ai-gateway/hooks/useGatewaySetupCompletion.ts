import { isGatewayConfigComplete } from "@/src/features/ai-gateway/components/GatewaySetupPage/fns/isGatewayConfigComplete";
import {
  getGatewaySetupCompletion,
  type GatewaySetupCompletion,
} from "@/src/features/ai-gateway/fns/getGatewaySetupCompletion";
import { api } from "@/src/utils/api";

/**
 * How far an organization's gateway setup got. Pass the organization only for
 * gateway managers: the queries are manager-only. Null while loading, so
 * callers never show progress they have not received yet.
 */
export function useGatewaySetupCompletion(
  organizationId: string | undefined,
): GatewaySetupCompletion | null {
  const input = { orgId: organizationId ?? "" };
  const options = { enabled: organizationId !== undefined };
  const config = api.aiGateway.getConfig.useQuery(input, options);
  const connections = api.aiGateway.listConnections.useQuery(input, options);
  // Managers see every key of the organization, so one row answers "has a key".
  const apiKeys = api.aiGateway.listApiKeys.useQuery(
    { ...input, page: 0, limit: 1 },
    options,
  );

  if (!config.data || !connections.data || !apiKeys.data) return null;

  return getGatewaySetupCompletion({
    isConfigComplete: isGatewayConfigComplete(config.data.config),
    isRecording: config.data.config?.ingestionMode !== "NONE",
    hasConnection: connections.data.data.length > 0,
    hasSpendLimits: config.data.hasSpendLimits,
    hasApiKey: apiKeys.data.totalCount > 0,
  });
}
