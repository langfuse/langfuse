import type { PrismaClient } from "@langfuse/shared/src/db";
import { z } from "zod/v4";

import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { filterGatewayPolicyForServer } from "@/src/features/ai-gateway/fns/gatewayPatterns/filterGatewayPolicyForServer";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { isGatewayMcpEnabledForOrganization } from "@/src/features/ai-gateway/server/availability";
import { GatewayControlPlaneError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";
import { GatewayMcpCredentialService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpCredentialService";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
import {
  GatewayMcpServerRepository,
  type GatewayMcpServerWithCredentialsRecord,
} from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerRepository";
import {
  GatewayResolveBaseAttributionSchema,
  gatewayResolveIngestionFields,
} from "@/src/features/ai-gateway/server/provider/registry";
import { enforceGatewayRateLimits } from "@/src/features/ai-gateway/server/resolve/gatewayRateLimit";
import {
  type CachedMcpServer,
  type CachedRemoteMcpServer,
  type CachedVirtualMcpServer,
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
  "oauth_user",
  "oauth_client_credentials",
]);

const MCP_AUTH_TYPE_META = {
  API_KEY_SHARED: {
    wireAuthType: "api_key_shared" as const,
    scope: "shared" as const,
    setupTab: GATEWAY_MCP_DETAIL_TABS.settings,
    missingStatus: "missing_shared_credential" as const,
  },
  API_KEY_USER: {
    wireAuthType: "api_key_user" as const,
    scope: "user" as const,
    setupTab: GATEWAY_MCP_DETAIL_TABS.connect,
    missingStatus: "missing_user_credential" as const,
  },
  OAUTH_USER: {
    wireAuthType: "oauth_user" as const,
    scope: "user" as const,
    setupTab: GATEWAY_MCP_DETAIL_TABS.connect,
    missingStatus: "missing_user_credential" as const,
  },
  OAUTH_CLIENT_CREDENTIALS: {
    wireAuthType: "oauth_client_credentials" as const,
    scope: "shared" as const,
    setupTab: GATEWAY_MCP_DETAIL_TABS.settings,
    missingStatus: "missing_shared_credential" as const,
  },
};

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

const GatewayMcpToolPolicyWireSchema = z
  .object({
    includes: z.array(z.string()),
    excludes: z.array(z.string()),
  })
  .strict();

const GatewayMcpRemoteTargetFieldsSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  auth_type: GatewayMcpAuthTypeWireSchema,
  credential_status: GatewayMcpCredentialStatusWireSchema,
  auth_header: GatewayMcpAuthHeaderWireSchema.nullable(),
  setup_url: z.url().nullable(),
  disabled_capabilities: z.array(GatewayMcpCapabilityWireSchema),
});

const GatewayMcpRemoteServerWireSchema =
  GatewayMcpRemoteTargetFieldsSchema.extend({
    type: z.literal("remote"),
  }).strict();

const GatewayMcpVirtualSourceWireSchema =
  GatewayMcpRemoteTargetFieldsSchema.extend({
    tools: z.array(z.string()),
  }).strict();

const GatewayMcpVirtualServerWireSchema = z
  .object({
    type: z.literal("virtual"),
    id: z.string(),
    name: z.string(),
    instructions: z.string().nullable(),
    sources: z.array(GatewayMcpVirtualSourceWireSchema),
  })
  .strict();

export const GatewayMcpResolveResponseSchema = z
  .object({
    version: z.literal(1),
    server: z.discriminatedUnion("type", [
      GatewayMcpRemoteServerWireSchema,
      GatewayMcpVirtualServerWireSchema,
    ]),
    tool_policies: z.array(GatewayMcpToolPolicyWireSchema),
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

type ResolvedRemoteSourceEntry = {
  server: CachedRemoteMcpServer;
  tools: string[];
  userCredential?: string | null;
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

    const { server } = resolvedServer;
    const virtualSourceNames =
      server.type === "VIRTUAL"
        ? server.sources.map((source) => source.serverName)
        : undefined;
    const matchingToolPolicies = context.mcpAccessPolicies.flatMap((policy) => {
      const narrowed = filterGatewayPolicyForServer(
        policy,
        server.name,
        virtualSourceNames,
      );
      return narrowed ? [narrowed] : [];
    });
    if (matchingToolPolicies.length === 0) {
      throw new GatewayControlPlaneError(
        `MCP server '${server.name}' is not allowed by your access policy`,
        403,
        "mcp_server_not_allowed",
      );
    }

    const { ingestionMode, ingestionProjectId, deliversToLangfuse } =
      requireGatewayIngestionConfig(context);

    const wireServer =
      server.type === "REMOTE"
        ? await this.buildRemoteServerWire({
            organizationId: context.organizationId,
            userId: context.userId,
            server,
            loadedUserCredential: resolvedServer.userCredential,
          })
        : await this.buildVirtualServerWire({
            organizationId: context.organizationId,
            userId: context.userId,
            server,
            preloadedSources: resolvedServer.resolvedSources,
          });

    return {
      version: 1,
      server: wireServer,
      tool_policies: matchingToolPolicies,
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

  private async buildRemoteServerWire(params: {
    organizationId: string;
    userId: string | null;
    server: CachedRemoteMcpServer;
    loadedUserCredential?: string | null;
  }): Promise<z.infer<typeof GatewayMcpRemoteServerWireSchema>> {
    const target = await this.resolveRemoteTargetWireFields({
      organizationId: params.organizationId,
      userId: params.userId,
      server: params.server,
      setupServerId: params.server.id,
      loadedUserCredential: params.loadedUserCredential,
    });
    return { type: "remote", ...target };
  }

  private async buildVirtualServerWire(params: {
    organizationId: string;
    userId: string | null;
    server: CachedVirtualMcpServer;
    preloadedSources?: ResolvedRemoteSourceEntry[];
  }): Promise<z.infer<typeof GatewayMcpVirtualServerWireSchema>> {
    const sourceEntries =
      params.preloadedSources ??
      (await this.resolveVirtualSources({
        organizationId: params.organizationId,
        userId: params.userId,
        sources: params.server.sources,
      }));

    const resolvedSources = await Promise.all(
      sourceEntries.map(async (entry) => ({
        // User-scoped setup URLs point at the virtual server's Connect tab so
        // callers authenticate all included sources in one place; shared
        // credentials are edited on the source server's own Settings tab.
        ...(await this.resolveRemoteTargetWireFields({
          organizationId: params.organizationId,
          userId: params.userId,
          server: entry.server,
          setupServerId:
            entry.server.authType === "API_KEY_USER" ||
            entry.server.authType === "OAUTH_USER"
              ? params.server.id
              : entry.server.id,
          loadedUserCredential: entry.userCredential,
        })),
        tools: entry.tools,
      })),
    );

    return {
      type: "virtual",
      id: params.server.id,
      name: params.server.name,
      instructions: params.server.instructions,
      sources: resolvedSources,
    };
  }

  private async resolveRemoteTargetWireFields(params: {
    organizationId: string;
    userId: string | null;
    server: CachedRemoteMcpServer;
    setupServerId: string;
    loadedUserCredential?: string | null;
  }): Promise<z.infer<typeof GatewayMcpRemoteTargetFieldsSchema>> {
    const credential = await this.resolveCredential(params);
    return {
      id: params.server.id,
      name: params.server.name,
      url: params.server.url,
      ...credential,
      disabled_capabilities: params.server.disabledCapabilities.map(
        (capability) =>
          capability.toLowerCase() as z.infer<
            typeof GatewayMcpCapabilityWireSchema
          >,
      ),
    };
  }

  private enqueueRemoteServerCacheWrites(
    writes: Promise<unknown>[],
    params: {
      organizationId: string;
      server: CachedRemoteMcpServer;
      userId: string | null;
      userEncryptedCredential?: string | null;
    },
  ): void {
    writes.push(
      this.cache.setMcpServer({
        organizationId: params.organizationId,
        name: params.server.name,
        server: params.server,
      }),
    );
    if (
      (params.server.authType === "API_KEY_USER" ||
        params.server.authType === "OAUTH_USER") &&
      params.userId
    ) {
      writes.push(
        this.cache.setMcpUserCredential({
          organizationId: params.organizationId,
          serverId: params.server.id,
          serverUpdatedAt: params.server.updatedAt,
          userId: params.userId,
          encryptedCredential: params.userEncryptedCredential ?? null,
        }),
      );
    }
  }

  private toResolvedSourceEntry(params: {
    organizationId: string;
    userId: string | null;
    record: GatewayMcpServerWithCredentialsRecord & {
      userEncryptedCredential?: string | null;
    };
    tools: string[];
    cacheWrites: Promise<unknown>[];
  }): ResolvedRemoteSourceEntry | null {
    const server = toCachedRemoteServer(params.record);
    if (!server) return null;
    this.enqueueRemoteServerCacheWrites(params.cacheWrites, {
      organizationId: params.organizationId,
      server,
      userId: params.userId,
      userEncryptedCredential: params.record.userEncryptedCredential,
    });
    return {
      server,
      tools: params.tools,
      userCredential:
        params.userId !== null
          ? (params.record.userEncryptedCredential ?? null)
          : undefined,
    };
  }

  private async resolveVirtualSources(params: {
    organizationId: string;
    userId: string | null;
    sources: CachedVirtualMcpServer["sources"];
  }): Promise<ResolvedRemoteSourceEntry[]> {
    if (params.sources.length === 0) return [];

    const cachedResults = await Promise.all(
      params.sources.map((source) =>
        this.cache.getMcpServer({
          organizationId: params.organizationId,
          name: source.serverName,
        }),
      ),
    );

    const missingIds: string[] = [];
    const byId = new Map<string, ResolvedRemoteSourceEntry>();
    const toolsByServerId = new Map(
      params.sources.map((source) => [source.serverId, source.tools]),
    );

    params.sources.forEach((source, index) => {
      const cached = cachedResults[index];
      if (
        cached?.hit &&
        cached.server?.type === "REMOTE" &&
        cached.server.id === source.serverId
      ) {
        byId.set(source.serverId, {
          server: cached.server,
          tools: source.tools,
        });
      } else if (!cached?.hit || cached.server?.id !== source.serverId) {
        missingIds.push(source.serverId);
      }
    });

    if (missingIds.length > 0) {
      const loadedRows = await this.repo.findManyByIdsWithCredentials({
        organizationId: params.organizationId,
        ids: missingIds,
        userId: params.userId ?? undefined,
      });
      const cacheWrites: Promise<unknown>[] = [];
      for (const loaded of loadedRows) {
        const entry = this.toResolvedSourceEntry({
          organizationId: params.organizationId,
          userId: params.userId,
          record: loaded,
          tools: toolsByServerId.get(loaded.id) ?? [],
          cacheWrites,
        });
        if (entry) {
          byId.set(loaded.id, entry);
        }
      }
      await Promise.all(cacheWrites);
    }

    return params.sources.flatMap((source) => {
      const entry = byId.get(source.serverId);
      return entry ? [entry] : [];
    });
  }

  private async resolveServer(params: {
    organizationId: string;
    serverName: string;
    userId: string | null;
    cached: Awaited<ReturnType<GatewayResolveCache["getMcpServer"]>>;
  }): Promise<{
    server: CachedMcpServer;
    userCredential?: string | null;
    resolvedSources?: ResolvedRemoteSourceEntry[];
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

    if (loaded.type === "VIRTUAL") {
      const preloadedSources: ResolvedRemoteSourceEntry[] = [];
      const cacheWrites: Promise<unknown>[] = [];

      for (const source of loaded.resolvedVirtualSources ?? []) {
        const entry = this.toResolvedSourceEntry({
          organizationId: params.organizationId,
          userId: params.userId,
          record: source.sourceServer,
          tools: source.tools,
          cacheWrites,
        });
        if (entry) {
          preloadedSources.push(entry);
        }
      }

      const virtualCacheEntry: CachedVirtualMcpServer = {
        type: "VIRTUAL",
        id: loaded.id,
        name: loaded.name,
        instructions: loaded.instructions,
        sources: preloadedSources.map((entry) => ({
          serverId: entry.server.id,
          serverName: entry.server.name,
          tools: entry.tools,
        })),
        updatedAt: loaded.updatedAt.getTime(),
      };
      cacheWrites.push(
        this.cache.setMcpServer({
          organizationId: params.organizationId,
          name: loaded.name,
          server: virtualCacheEntry,
        }),
      );
      await Promise.all(cacheWrites);

      return {
        server: virtualCacheEntry,
        resolvedSources: preloadedSources,
      };
    }

    const cacheEntry = toCachedRemoteServer(loaded);
    if (!cacheEntry) return null;

    const cacheWrites: Promise<unknown>[] = [];
    this.enqueueRemoteServerCacheWrites(cacheWrites, {
      organizationId: params.organizationId,
      server: cacheEntry,
      userId: params.userId,
      userEncryptedCredential: loaded.userEncryptedCredential,
    });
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
    server: CachedRemoteMcpServer;
    setupServerId: string;
    loadedUserCredential?: string | null;
  }): Promise<ResolvedMcpCredential> {
    const { organizationId, userId, server, setupServerId } = params;
    if (server.authType === "NONE") {
      return {
        auth_type: "none",
        credential_status: "ready",
        auth_header: null,
        setup_url: null,
      };
    }

    const meta = MCP_AUTH_TYPE_META[server.authType];
    const setupUrl = buildSetupUrl(
      organizationId,
      setupServerId,
      meta.setupTab,
    );

    if (meta.scope === "user" && !userId) {
      return {
        auth_type: meta.wireAuthType,
        credential_status: "missing_user_identity",
        auth_header: null,
        setup_url: setupUrl,
      };
    }

    const userEncryptedCredential =
      meta.scope === "user" && userId
        ? await this.resolveUserEncryptedCredential({
            organizationId,
            server,
            userId,
            loadedUserCredential: params.loadedUserCredential,
          })
        : null;

    let authHeader: { name: string; value: string } | null;
    if (server.authType === "OAUTH_USER" && userId) {
      authHeader = await this.oauthService.resolveBearerHeader({
        organizationId,
        server,
        userId,
        userEncryptedCredential,
        isResolvePath: true,
      });
    } else if (server.authType === "OAUTH_CLIENT_CREDENTIALS") {
      const m2m = await this.oauthService.resolveClientCredentialsBearerHeader({
        organizationId,
        server,
        isResolvePath: true,
      });
      authHeader = m2m.status === "ready" ? m2m.header : null;
    } else {
      authHeader = this.credentialService.decryptHeader({
        encryptedCredential:
          meta.scope === "user"
            ? userEncryptedCredential
            : server.encryptedCredential,
        headerName: server.authHeaderName,
        headerPrefix: server.authHeaderPrefix,
      });
    }

    return {
      auth_type: meta.wireAuthType,
      credential_status: authHeader ? "ready" : meta.missingStatus,
      auth_header: authHeader,
      setup_url: setupUrl,
    };
  }

  private async resolveUserEncryptedCredential(params: {
    organizationId: string;
    server: CachedRemoteMcpServer;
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

function toCachedRemoteServer(
  record: GatewayMcpServerWithCredentialsRecord,
): CachedRemoteMcpServer | null {
  if (record.type !== "REMOTE" || !record.url) return null;
  return {
    type: "REMOTE",
    id: record.id,
    name: record.name,
    url: record.url,
    authType: record.authType,
    authHeaderName: record.authHeaderName,
    authHeaderPrefix: record.authHeaderPrefix,
    oauthConfig: record.oauthConfig,
    encryptedCredential: record.encryptedCredential,
    disabledCapabilities: record.disabledCapabilities,
    updatedAt: record.updatedAt.getTime(),
  };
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
