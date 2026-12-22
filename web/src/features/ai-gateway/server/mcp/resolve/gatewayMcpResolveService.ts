import type { PrismaClient } from "@langfuse/shared/src/db";
import { z } from "zod/v4";

import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { formatVirtualMcpToolName } from "@/src/features/ai-gateway/fns/formatVirtualMcpToolName";
import { filterGatewayMcpToolsByPolicy } from "@/src/features/ai-gateway/fns/gatewayPatterns/filterGatewayMcpToolsByPolicy";
import { filterGatewayPolicyForServer } from "@/src/features/ai-gateway/fns/gatewayPatterns/filterGatewayPolicyForServer";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { GatewayControlPlaneError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";
import { GatewayMcpCredentialService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpCredentialService";
import {
  GatewayMcpOAuthService,
  type OnLoginProviderWait,
} from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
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
  type CachedRemoteMcpServer,
  type CachedResolveContext,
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
    updated_at: z.number().int().nonnegative(),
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
    // Lets the gateway exclude this wait from its overhead metric.
    login_provider_wait_ms: z.number().int().nonnegative().optional(),
    ...gatewayResolveIngestionFields,
  })
  .strict();

export type GatewayMcpResolveResponse = z.infer<
  typeof GatewayMcpResolveResponseSchema
>;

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

    // Enforce server-level access policy before touching Redis or Postgres so
    // disallowed callers cannot enumerate server names or fill negative cache.
    const serverAllowedByPolicy = context.mcpAccessPolicies.some(
      (policy) =>
        filterGatewayPolicyForServer(policy, params.serverName) !== null,
    );
    if (!serverAllowedByPolicy) {
      throw new GatewayControlPlaneError(
        `MCP server '${params.serverName}' is not allowed by your access policy`,
        403,
        "mcp_server_not_allowed",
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
    const matchingToolPolicies = context.mcpAccessPolicies.flatMap((policy) => {
      const narrowed = filterGatewayPolicyForServer(policy, server.name);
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

    // Virtual servers resolve their sources in parallel, so waits overlap and must
    // not be summed.
    let loginProviderWaitMs = 0;
    const onLoginProviderWait: OnLoginProviderWait = (waitMs) => {
      loginProviderWaitMs = Math.max(loginProviderWaitMs, waitMs);
    };

    const wireServer =
      server.type === "REMOTE"
        ? await this.buildRemoteServerWire({
            organizationId: context.organizationId,
            userId: context.userId,
            server,
            loadedUserCredential: resolvedServer.userCredential,
            onLoginProviderWait,
          })
        : await this.buildVirtualServerWire({
            organizationId: context.organizationId,
            userId: context.userId,
            server,
            preloadedSources: resolvedServer.resolvedSources,
            onLoginProviderWait,
          });

    return {
      version: 1,
      server: wireServer,
      tool_policies:
        server.type === "VIRTUAL"
          ? [this.buildVirtualToolPolicy(context.mcpAccessPolicies, server)]
          : matchingToolPolicies,
      attribution: buildGatewayResolveBaseAttribution(
        context,
        ingestionProjectId,
      ),
      login_provider_wait_ms: loginProviderWaitMs || undefined,
      ...buildGatewayResolveIngestionPayload({
        organizationId: context.organizationId,
        ingestionMode,
        ingestionProjectId,
        deliversToLangfuse,
      }),
    };
  }

  /**
   * The gateway only sees `<source>__<tool>` names, which policies never match, so
   * every source tool is checked here and the blocked ones are excluded by full name.
   */
  private buildVirtualToolPolicy(
    policies: CachedResolveContext["mcpAccessPolicies"],
    server: CachedVirtualMcpServer,
  ): z.infer<typeof GatewayMcpToolPolicyWireSchema> {
    const excludes = server.sources.flatMap(({ serverName, tools }) => {
      const allowed = new Set(
        policies.flatMap((policy) =>
          filterGatewayMcpToolsByPolicy({
            policy,
            serverName: server.name,
            sourceServerName: serverName,
            tools,
          }),
        ),
      );
      return tools
        .filter((tool) => !allowed.has(tool))
        .map((tool) =>
          `${server.name}:${formatVirtualMcpToolName(serverName, tool)}`.toLowerCase(),
        );
    });
    return { includes: ["*"], excludes };
  }

  private async buildRemoteServerWire(params: {
    organizationId: string;
    userId: string | null;
    server: CachedRemoteMcpServer;
    loadedUserCredential?: string | null;
    onLoginProviderWait: OnLoginProviderWait;
  }): Promise<z.infer<typeof GatewayMcpRemoteServerWireSchema>> {
    const target = await this.resolveRemoteTargetWireFields({
      organizationId: params.organizationId,
      userId: params.userId,
      server: params.server,
      setupServerId: params.server.id,
      loadedUserCredential: params.loadedUserCredential,
      onLoginProviderWait: params.onLoginProviderWait,
    });
    return { type: "remote", ...target };
  }

  private async buildVirtualServerWire(params: {
    organizationId: string;
    userId: string | null;
    server: CachedVirtualMcpServer;
    preloadedSources?: ResolvedRemoteSourceEntry[];
    onLoginProviderWait: OnLoginProviderWait;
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
          onLoginProviderWait: params.onLoginProviderWait,
        })),
        updated_at: entry.server.updatedAt,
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
    onLoginProviderWait: OnLoginProviderWait;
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

  private async cacheRemoteServer(params: {
    organizationId: string;
    server: CachedRemoteMcpServer;
    userId: string | null;
    userEncryptedCredential?: string | null;
  }) {
    const writes: Promise<unknown>[] = [
      this.cache.setMcpServer({
        organizationId: params.organizationId,
        name: params.server.name,
        server: params.server,
      }),
    ];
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
    await Promise.all(writes);
  }

  private async resolveVirtualSources(params: {
    organizationId: string;
    userId: string | null;
    sources: CachedVirtualMcpServer["sources"];
  }) {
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
      const loadedEntries = loadedRows.flatMap((loaded) => {
        const entry = toResolvedSourceEntry(
          loaded,
          toolsByServerId.get(loaded.id) ?? [],
          params.userId,
        );
        return entry ? [entry] : [];
      });
      for (const entry of loadedEntries) {
        byId.set(entry.server.id, entry);
      }
      await Promise.all(
        loadedEntries.map((entry) =>
          this.cacheRemoteServer({
            organizationId: params.organizationId,
            server: entry.server,
            userId: params.userId,
            userEncryptedCredential: entry.userCredential,
          }),
        ),
      );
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
  }) {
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
      const preloadedSources = (loaded.resolvedVirtualSources ?? []).flatMap(
        (source) => {
          const entry = toResolvedSourceEntry(
            source.sourceServer,
            source.tools,
            params.userId,
          );
          return entry ? [entry] : [];
        },
      );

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
      await Promise.all([
        this.cache.setMcpServer({
          organizationId: params.organizationId,
          name: loaded.name,
          server: virtualCacheEntry,
        }),
        ...preloadedSources.map((entry) =>
          this.cacheRemoteServer({
            organizationId: params.organizationId,
            server: entry.server,
            userId: params.userId,
            userEncryptedCredential: entry.userCredential,
          }),
        ),
      ]);

      return {
        server: virtualCacheEntry,
        resolvedSources: preloadedSources,
      };
    }

    const cacheEntry = toCachedRemoteServer(loaded);
    if (!cacheEntry) return null;

    await this.cacheRemoteServer({
      organizationId: params.organizationId,
      server: cacheEntry,
      userId: params.userId,
      userEncryptedCredential: loaded.userEncryptedCredential,
    });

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
    onLoginProviderWait: OnLoginProviderWait;
  }) {
    const { organizationId, userId, server, setupServerId } = params;
    if (server.authType === "NONE") {
      return {
        auth_type: "none" as const,
        credential_status: "ready" as const,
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
        credential_status: "missing_user_identity" as const,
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
        onLoginProviderWait: params.onLoginProviderWait,
      });
    } else if (server.authType === "OAUTH_CLIENT_CREDENTIALS") {
      const m2m = await this.oauthService.resolveClientCredentialsBearerHeader({
        organizationId,
        server,
        isResolvePath: true,
        onLoginProviderWait: params.onLoginProviderWait,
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
      credential_status: authHeader ? ("ready" as const) : meta.missingStatus,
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

function toResolvedSourceEntry(
  record: GatewayMcpServerWithCredentialsRecord & {
    userEncryptedCredential?: string | null;
  },
  tools: string[],
  userId: string | null,
): ResolvedRemoteSourceEntry | null {
  const server = toCachedRemoteServer(record);
  if (!server) return null;
  return {
    server,
    tools,
    userCredential:
      userId !== null ? (record.userEncryptedCredential ?? null) : undefined,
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
