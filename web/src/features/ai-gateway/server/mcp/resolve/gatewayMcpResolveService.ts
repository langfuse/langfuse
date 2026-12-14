import type { PrismaClient } from "@langfuse/shared/src/db";
import { z } from "zod/v4";

import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { isGatewayMcpEnabledForOrganization } from "@/src/features/ai-gateway/server/availability";
import { GatewayControlPlaneError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";
import { GatewayMcpCredentialService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpCredentialService";
import { GatewayMcpServerRepository } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerRepository";
import {
  GatewayResolveBaseAttributionSchema,
  gatewayResolveIngestionFields,
} from "@/src/features/ai-gateway/server/provider/registry";
import { enforceGatewayRateLimits } from "@/src/features/ai-gateway/server/resolve/gatewayRateLimit";
import {
  type CachedMcpServer,
  type EncryptedMcpAuthHeaders,
  GatewayResolveCache,
} from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import {
  buildGatewayResolveBaseAttribution,
  buildGatewayResolveIngestionPayload,
  requireGatewayIngestionConfig,
} from "@/src/features/ai-gateway/server/resolve/resolveService";
import { getProductBaseUrl } from "@/src/utils/base-url";

const GatewayMcpCapabilityWireSchema = z.enum([
  "tools",
  "prompts",
  "resources",
]);

const GatewayMcpAuthTypeWireSchema = z.enum([
  "none",
  "api_key_shared",
  "api_key_user",
]);

const GatewayMcpCredentialStatusWireSchema = z.enum([
  "ready",
  "missing_user_credential",
  "missing_user_identity",
  "missing_shared_credential",
]);

const GatewayMcpAuthHeaderWireSchema = z
  .object({
    name: z.string().min(1),
    value: z.string().min(1),
  })
  .strict();

export const GatewayMcpResolveResponseSchema = z
  .object({
    version: z.literal(1),
    server: z
      .object({
        id: z.string(),
        name: z.string(),
        url: z.string(),
        auth_type: GatewayMcpAuthTypeWireSchema,
        credential_status: GatewayMcpCredentialStatusWireSchema,
        auth_header: GatewayMcpAuthHeaderWireSchema.nullable(),
        setup_url: z.url().nullable(),
        disabled_capabilities: z.array(GatewayMcpCapabilityWireSchema),
      })
      .strict(),
    attribution: GatewayResolveBaseAttributionSchema,
    ...gatewayResolveIngestionFields,
  })
  .strict();

export type GatewayMcpResolveResponse = z.infer<
  typeof GatewayMcpResolveResponseSchema
>;

type ResolvedMcpCredential = {
  auth_type: z.infer<typeof GatewayMcpAuthTypeWireSchema>;
  credential_status: z.infer<typeof GatewayMcpCredentialStatusWireSchema>;
  auth_header: z.infer<typeof GatewayMcpAuthHeaderWireSchema> | null;
  setup_url: string | null;
};

export class GatewayMcpResolveService {
  private readonly authenticator: GatewayApiKeyAuthenticator;
  private readonly cache: GatewayResolveCache;
  private readonly repo: GatewayMcpServerRepository;
  private readonly credentialService: GatewayMcpCredentialService;

  constructor(prisma: PrismaClient) {
    this.authenticator = new GatewayApiKeyAuthenticator(prisma);
    this.cache = new GatewayResolveCache();
    this.repo = new GatewayMcpServerRepository(prisma);
    this.credentialService = new GatewayMcpCredentialService(prisma);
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

    // Overlap only the Redis cache lookup with rate limiting so a rate-limited
    // caller never falls through to Postgres.
    const cachedServerPromise = this.cache.getMcpServer({
      organizationId: context.organizationId,
      name: params.serverName,
    });
    cachedServerPromise.catch(() => {});

    await enforceGatewayRateLimits({
      context,
      requestBytes: params.requestBytes,
    });

    const cachedServer = await cachedServerPromise;
    const server = await this.resolveServer({
      organizationId: context.organizationId,
      serverName: params.serverName,
      cached: cachedServer,
    });
    if (!server) {
      throw new GatewayControlPlaneError(
        `MCP server '${params.serverName}' not found`,
        404,
        "mcp_server_not_found",
      );
    }

    const { ingestionMode, ingestionProjectId, deliversToLangfuse } =
      requireGatewayIngestionConfig(context);

    const credential = await this.resolveCredential({
      organizationId: context.organizationId,
      userId: context.userId,
      server,
    });

    return {
      version: 1,
      server: {
        id: server.id,
        name: server.name,
        url: server.url,
        ...credential,
        disabled_capabilities: server.disabledCapabilities.map(
          (capability) =>
            capability.toLowerCase() as z.infer<
              typeof GatewayMcpCapabilityWireSchema
            >,
        ),
      },
      attribution: buildGatewayResolveBaseAttribution(
        context,
        ingestionProjectId,
      ),
      ...buildGatewayResolveIngestionPayload({
        organizationId: context.organizationId,
        ingestionMode,
        ingestionProjectId,
        deliversToLangfuse,
      }),
    };
  }

  private async resolveServer(params: {
    organizationId: string;
    serverName: string;
    cached: Awaited<ReturnType<GatewayResolveCache["getMcpServer"]>>;
  }): Promise<CachedMcpServer | null> {
    if (params.cached.hit) {
      return params.cached.server;
    }

    const server = await this.repo.findByNameWithCredentials({
      organizationId: params.organizationId,
      name: params.serverName,
    });
    if (!server) {
      await this.cache.setMcpServer({
        organizationId: params.organizationId,
        name: params.serverName,
        server: null,
      });
      return null;
    }

    const cacheEntry: CachedMcpServer = {
      id: server.id,
      name: server.name,
      url: server.url,
      authType: server.authType,
      authHeaderName: server.authHeaderName,
      authHeaderPrefix: server.authHeaderPrefix,
      encryptedAuthHeaders: this.credentialService.parseStoredEncryptedHeaders(
        server.encryptedAuthHeaders,
      ),
      disabledCapabilities: server.disabledCapabilities,
    };
    await this.cache.setMcpServer({
      organizationId: params.organizationId,
      name: server.name,
      server: cacheEntry,
    });

    return cacheEntry;
  }

  private async resolveCredential(params: {
    organizationId: string;
    userId: string | null;
    server: CachedMcpServer;
  }): Promise<ResolvedMcpCredential> {
    const { organizationId, userId, server } = params;

    switch (server.authType) {
      case "NONE":
        return {
          auth_type: "none",
          credential_status: "ready",
          auth_header: null,
          setup_url: null,
        };
      case "API_KEY_SHARED": {
        const setupUrl = buildSetupUrl(
          organizationId,
          server.id,
          GATEWAY_MCP_DETAIL_TABS.settings,
        );
        const authHeader = server.encryptedAuthHeaders
          ? this.credentialService.decryptHeader({
              encryptedHeaders: server.encryptedAuthHeaders,
              headerName: server.authHeaderName,
              headerPrefix: server.authHeaderPrefix,
            })
          : null;
        if (!authHeader) {
          return {
            auth_type: "api_key_shared",
            credential_status: "missing_shared_credential",
            auth_header: null,
            setup_url: setupUrl,
          };
        }
        return {
          auth_type: "api_key_shared",
          credential_status: "ready",
          auth_header: authHeader,
          setup_url: setupUrl,
        };
      }
      case "API_KEY_USER": {
        const setupUrl = buildSetupUrl(
          organizationId,
          server.id,
          GATEWAY_MCP_DETAIL_TABS.connect,
        );
        if (!userId) {
          return {
            auth_type: "api_key_user",
            credential_status: "missing_user_identity",
            auth_header: null,
            setup_url: setupUrl,
          };
        }
        const encryptedHeaders = await this.resolveUserEncryptedHeaders({
          organizationId,
          serverId: server.id,
          userId,
        });
        const authHeader = encryptedHeaders
          ? this.credentialService.decryptHeader({
              encryptedHeaders,
              headerName: server.authHeaderName,
              headerPrefix: server.authHeaderPrefix,
            })
          : null;
        if (!authHeader) {
          return {
            auth_type: "api_key_user",
            credential_status: "missing_user_credential",
            auth_header: null,
            setup_url: setupUrl,
          };
        }
        return {
          auth_type: "api_key_user",
          credential_status: "ready",
          auth_header: authHeader,
          setup_url: setupUrl,
        };
      }
      default: {
        const exhaustive: never = server.authType;
        throw new Error(`Unsupported MCP auth type: ${exhaustive}`);
      }
    }
  }

  private async resolveUserEncryptedHeaders(params: {
    organizationId: string;
    serverId: string;
    userId: string;
  }): Promise<EncryptedMcpAuthHeaders | null> {
    const cached = await this.cache.getMcpUserCredential(params);
    if (cached.hit) {
      return cached.encryptedAuthHeaders;
    }

    const raw = await this.repo.findUserCredentialEncryptedHeaders(params);
    const parsed = this.credentialService.parseStoredEncryptedHeaders(raw);
    await this.cache.setMcpUserCredential({
      ...params,
      encryptedAuthHeaders: parsed,
    });
    return parsed;
  }
}

function buildSetupUrl(
  organizationId: string,
  serverId: string,
  tab: "connect" | "settings",
): string {
  const baseUrl = getProductBaseUrl();
  const basePath = baseUrl.pathname.replace(/\/$/, "");
  const serverPath = buildGatewayMcpServerPath(organizationId, serverId, {
    tab,
  });
  return `${baseUrl.origin}${basePath}${serverPath}`;
}
