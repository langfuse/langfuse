import type { PrismaClient } from "@langfuse/shared/src/db";
import { z } from "zod/v4";

import { getEffectiveGatewayIngestionMode } from "@/src/features/ai-gateway/fns/gatewayIngestionModePolicy";
import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { isGatewayMcpEnabledForOrganization } from "@/src/features/ai-gateway/server/availability";
import { GatewayControlPlaneError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";
import { enforceGatewayRateLimits } from "@/src/features/ai-gateway/server/resolve/gatewayRateLimit";
import {
  type CachedMcpServer,
  type CachedResolveContext,
  GatewayResolveCache,
} from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { createGatewayIngestionGrant } from "@/src/features/ai-gateway/server/resolve/resolveService";
import { GatewayMcpServerRepository } from "./gatewayMcpServerRepository";

const GatewayMcpCapabilityWireSchema = z.enum([
  "tools",
  "prompts",
  "resources",
  "elicitation",
]);

export const GatewayMcpResolveResponseSchema = z.object({
  version: z.literal(1),
  server: z.object({
    id: z.string(),
    name: z.string(),
    url: z.string(),
    auth_type: z.literal("none"),
    disabled_capabilities: z.array(GatewayMcpCapabilityWireSchema),
  }),
  attribution: z.object({
    organization_id: z.string(),
    project_id: z.string().nullable(),
    api_key_id: z.string(),
  }),
  ingestion_mode: z.enum(["none", "usage", "full"]),
  ingestion: z
    .object({
      access_token: z.string(),
      token_type: z.literal("Bearer"),
      expires_at: z.number().int(),
    })
    .nullable(),
});

export type GatewayMcpResolveResponse = z.infer<
  typeof GatewayMcpResolveResponseSchema
>;

export class GatewayMcpResolveService {
  private readonly authenticator: GatewayApiKeyAuthenticator;
  private readonly cache: GatewayResolveCache;
  private readonly repo: GatewayMcpServerRepository;

  constructor(prisma: PrismaClient) {
    this.authenticator = new GatewayApiKeyAuthenticator(prisma);
    this.cache = new GatewayResolveCache();
    this.repo = new GatewayMcpServerRepository(prisma);
  }

  async resolve(params: {
    fastHashedSecretKey: string;
    serverName: string;
    requestBytes: number;
  }): Promise<GatewayMcpResolveResponse> {
    const context = await this.authenticator.authenticateKey({
      fastHashedSecretKey: params.fastHashedSecretKey,
      apiFormat: "openai.responses",
    });

    if (!isGatewayMcpEnabledForOrganization(context.organizationId)) {
      throw new GatewayControlPlaneError(
        "MCP gateway is not enabled in this environment",
        403,
        "mcp_not_enabled",
      );
    }

    await enforceGatewayRateLimits({
      context,
      requestBytes: params.requestBytes,
    });

    const server = await this.findEnabledServer({
      organizationId: context.organizationId,
      serverName: params.serverName,
    });
    if (!server) {
      throw new GatewayControlPlaneError(
        `MCP server '${params.serverName}' not found`,
        404,
        "mcp_server_not_found",
      );
    }

    const ingestionMode = getEffectiveIngestionMode(context);
    const deliversToLangfuse = ingestionMode !== "NONE";
    if (!ingestionMode || (deliversToLangfuse && !context.ingestionProjectId)) {
      throw new GatewayControlPlaneError(
        "Gateway ingestion project is unavailable",
        403,
      );
    }

    const ingestion =
      deliversToLangfuse && context.ingestionProjectId
        ? createGatewayIngestionGrant({
            mode: ingestionMode,
            organizationId: context.organizationId,
            projectId: context.ingestionProjectId,
          })
        : null;

    return {
      version: 1,
      server: {
        id: server.id,
        name: server.name,
        url: server.url,
        auth_type: "none",
        disabled_capabilities: server.disabledCapabilities.map(
          (capability) =>
            capability.toLowerCase() as z.infer<
              typeof GatewayMcpCapabilityWireSchema
            >,
        ),
      },
      attribution: {
        organization_id: context.organizationId,
        project_id: context.ingestionProjectId,
        api_key_id: context.apiKeyId,
      },
      ingestion_mode:
        ingestionMode.toLowerCase() as GatewayMcpResolveResponse["ingestion_mode"],
      ingestion,
    };
  }

  private async findEnabledServer(params: {
    organizationId: string;
    serverName: string;
  }): Promise<CachedMcpServer | null> {
    const cached = await this.cache.getMcpServer({
      organizationId: params.organizationId,
      name: params.serverName,
    });
    if (cached.hit) {
      return cached.server?.status === "ENABLED" ? cached.server : null;
    }

    const servers = await this.repo.findAllForOrganization(
      params.organizationId,
    );
    const cacheEntries: CachedMcpServer[] = servers.map((server) => ({
      id: server.id,
      name: server.name,
      url: server.url,
      status: server.status,
      authType: server.authType,
      disabledCapabilities: server.disabledCapabilities,
    }));
    await this.cache.setMcpServers({
      organizationId: params.organizationId,
      servers: cacheEntries,
    });

    const matched = cacheEntries.find(
      (server) => server.name === params.serverName,
    );
    return matched?.status === "ENABLED" ? matched : null;
  }
}

function getEffectiveIngestionMode(
  context: Pick<CachedResolveContext, "ingestionMode">,
) {
  return (
    context.ingestionMode &&
    getEffectiveGatewayIngestionMode(context.ingestionMode)
  );
}
