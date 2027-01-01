import { prisma } from "@langfuse/shared/src/db";

import { gatewayApiFormats } from "@/src/features/ai-gateway/server/provider/registry";
import { GatewayResolveCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";

/** cacheResolvedGatewayKey stores a resolve context for a gateway key and returns a probe for whether it is still cached */
export async function cacheResolvedGatewayKey({
  orgId,
  apiKeyId,
  name,
}: {
  orgId: string;
  apiKeyId: string;
  name: string;
}) {
  const { fastHashedSecretKey } = await prisma.apiKey.findUniqueOrThrow({
    where: { id: apiKeyId },
    select: { fastHashedSecretKey: true },
  });
  const cache = new GatewayResolveCache();
  const entry = {
    fastHashedSecretKey: fastHashedSecretKey!,
    apiFormat: gatewayApiFormats[0],
  };
  await cache.set({
    ...entry,
    context: resolveContext({ orgId, apiKeyId, name }),
  });
  return async () => (await cache.get(entry)) !== null;
}

function resolveContext({
  orgId,
  apiKeyId,
  name,
}: {
  orgId: string;
  apiKeyId: string;
  name: string;
}) {
  return {
    organizationId: orgId,
    apiKeyId,
    userId: null,
    apiKeyName: name,
    userName: null,
    userEmail: null,
    userGroups: [],
    keyMetadata: {},
    keyAllowedModels: null,
    modelAccessPolicies: null,
    mcpAccessPolicies: [],
    spendLimits: [],
    guardrails: [],
    rateLimitPolicies: [],
    ingestionProjectId: null,
    ingestionMode: null,
    plan: "cloud:hobby" as const,
    rateLimitOverrides: [],
    connections: [],
  };
}
