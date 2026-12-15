import type { PrismaClient } from "@langfuse/shared/src/db";
import { z } from "zod/v4";

import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { isGatewayMcpEnabledForOrganization } from "@/src/features/ai-gateway/server/availability";
import { GatewayControlPlaneError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";
import { GatewayMcpCredentialService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpCredentialService";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpOAuthService";
import { GatewayMcpServerRepository } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerRepository";
import {
  GatewayResolveBaseAttributionSchema,
  gatewayResolveIngestionFields,
} from "@/src/features/ai-gateway/server/provider/registry";
import { enforceGatewayRateLimits } from "@/src/features/ai-gateway/server/resolve/gatewayRateLimit";
import {
  type CachedMcpServer,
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
  "oauth_shared",
  "oauth_user",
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
  private readonly oauthService: GatewayMcpOAuthService;

  constructor(prisma: PrismaClient) {
    this.authenticator = new GatewayApiKeyAuthenticator(prisma);
    this.cache = new GatewayResolveCache();
    this.repo = new GatewayMcpServerRepository(prisma);
    this.credentialService = new GatewayMcpCredentialService(prisma);
    this.oauthService = new GatewayMcpOAuthService(prisma);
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

    // Overlap the server cache lookup with rate limiting so a rate-limited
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
    const resolvedServer = await this.resolveServer({
      organizationId: context.organizationId,
      serverName: params.serverName,
      userId: context.userId,
      cached: cachedServer,
    });
    if (!resolvedServer) {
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
      server: resolvedServer.server,
      loadedUserCredential: resolvedServer.userCredential,
    });

    const { server } = resolvedServer;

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
    userId: string | null;
    cached: Awaited<ReturnType<GatewayResolveCache["getMcpServer"]>>;
  }): Promise<{
    server: CachedMcpServer;
    userCredential?: string | null;
  } | null> {
    if (params.cached.hit) {
      return params.cached.server ? { server: params.cached.server } : null;
    }

    const loaded = await this.repo.findByNameWithCredentials({
      organizationId: params.organizationId,
      name: params.serverName,
      userId: params.userId ?? undefined,
    });
    if (!loaded) {
      await this.cache.setMcpServer({
        organizationId: params.organizationId,
        name: params.serverName,
        server: null,
      });
      return null;
    }

    const cacheEntry: CachedMcpServer = {
      id: loaded.id,
      name: loaded.name,
      url: loaded.url,
      authType: loaded.authType,
      authHeaderName: loaded.authHeaderName,
      authHeaderPrefix: loaded.authHeaderPrefix,
      oauthConfig: loaded.oauthConfig,
      encryptedCredential: loaded.encryptedCredential,
      disabledCapabilities: loaded.disabledCapabilities,
      updatedAt: loaded.updatedAt.getTime(),
    };
    const cacheWrites: Promise<unknown>[] = [
      this.cache.setMcpServer({
        organizationId: params.organizationId,
        name: loaded.name,
        server: cacheEntry,
      }),
    ];
    if (
      (loaded.authType === "API_KEY_USER" ||
        loaded.authType === "OAUTH_USER") &&
      params.userId
    ) {
      cacheWrites.push(
        this.cache.setMcpUserCredential({
          organizationId: params.organizationId,
          serverId: loaded.id,
          serverUpdatedAt: cacheEntry.updatedAt,
          userId: params.userId,
          encryptedCredential: loaded.userEncryptedCredential ?? null,
        }),
      );
    }
    await Promise.all(cacheWrites);

    return {
      server: cacheEntry,
      userCredential:
        params.userId !== null
          ? (loaded.userEncryptedCredential ?? null)
          : undefined,
    };
  }

  private async resolveCredential(params: {
    organizationId: string;
    userId: string | null;
    server: CachedMcpServer;
    loadedUserCredential?: string | null;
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
        const authHeader = this.credentialService.decryptHeader({
          encryptedCredential: server.encryptedCredential,
          headerName: server.authHeaderName,
          headerPrefix: server.authHeaderPrefix,
        });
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
        const encryptedCredential = await this.resolveUserEncryptedCredential({
          organizationId,
          server,
          userId,
          loadedUserCredential: params.loadedUserCredential,
        });
        const authHeader = this.credentialService.decryptHeader({
          encryptedCredential,
          headerName: server.authHeaderName,
          headerPrefix: server.authHeaderPrefix,
        });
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
      case "OAUTH_SHARED": {
        const setupUrl = buildSetupUrl(
          organizationId,
          server.id,
          GATEWAY_MCP_DETAIL_TABS.settings,
        );
        const token = await this.oauthService.resolveAccessToken({
          organizationId,
          server: {
            id: server.id,
            name: server.name,
            url: server.url,
            authType: "OAUTH_SHARED",
            oauthConfig: server.oauthConfig,
            encryptedCredential: server.encryptedCredential,
          },
          isResolvePath: true,
        });
        if (token.status !== "ready") {
          return {
            auth_type: "oauth_shared",
            credential_status: "missing_shared_credential",
            auth_header: null,
            setup_url: setupUrl,
          };
        }
        return {
          auth_type: "oauth_shared",
          credential_status: "ready",
          auth_header: {
            name: "Authorization",
            value: `Bearer ${token.accessToken}`,
          },
          setup_url: setupUrl,
        };
      }
      case "OAUTH_USER": {
        const setupUrl = buildSetupUrl(
          organizationId,
          server.id,
          GATEWAY_MCP_DETAIL_TABS.connect,
        );
        if (!userId) {
          return {
            auth_type: "oauth_user",
            credential_status: "missing_user_identity",
            auth_header: null,
            setup_url: setupUrl,
          };
        }
        const encryptedCredential = await this.resolveUserEncryptedCredential({
          organizationId,
          server,
          userId,
          loadedUserCredential: params.loadedUserCredential,
        });
        const token = await this.oauthService.resolveAccessToken({
          organizationId,
          server: {
            id: server.id,
            name: server.name,
            url: server.url,
            authType: "OAUTH_USER",
            oauthConfig: server.oauthConfig,
            encryptedCredential: server.encryptedCredential,
          },
          userId,
          userEncryptedCredential: encryptedCredential,
          isResolvePath: true,
        });
        if (token.status !== "ready") {
          return {
            auth_type: "oauth_user",
            credential_status: "missing_user_credential",
            auth_header: null,
            setup_url: setupUrl,
          };
        }
        return {
          auth_type: "oauth_user",
          credential_status: "ready",
          auth_header: {
            name: "Authorization",
            value: `Bearer ${token.accessToken}`,
          },
          setup_url: setupUrl,
        };
      }
      default: {
        const exhaustive: never = server.authType;
        throw new Error(`Unsupported MCP auth type: ${exhaustive}`);
      }
    }
  }

  private async resolveUserEncryptedCredential(params: {
    organizationId: string;
    server: CachedMcpServer;
    userId: string;
    loadedUserCredential?: string | null;
  }): Promise<string | null> {
    if (params.loadedUserCredential !== undefined) {
      return params.loadedUserCredential;
    }

    const cached = await this.cache.getMcpUserCredential({
      organizationId: params.organizationId,
      serverId: params.server.id,
      serverUpdatedAt: params.server.updatedAt,
      userId: params.userId,
    });
    if (cached.hit) {
      return cached.encryptedCredential;
    }

    const encryptedCredential = await this.repo.findUserEncryptedCredential({
      organizationId: params.organizationId,
      serverId: params.server.id,
      userId: params.userId,
    });
    await this.cache.setMcpUserCredential({
      organizationId: params.organizationId,
      serverId: params.server.id,
      serverUpdatedAt: params.server.updatedAt,
      userId: params.userId,
      encryptedCredential,
    });
    return encryptedCredential;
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
