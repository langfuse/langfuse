import {
  apiKeyCacheInvalidated,
  createGatewayResolveContextCacheKey,
  logger,
  markCacheEntriesInvalidated,
  recordIncrement,
  redis as defaultRedis,
} from "@langfuse/shared/src/server";
import { CloudConfigRateLimit, type Plan, plans } from "@langfuse/shared";
import type { Cluster, Redis } from "ioredis";
import type { Prisma } from "@langfuse/shared/src/db";
import { z } from "zod/v4";

import { env } from "@/src/env.mjs";
// Imported from the registry rather than the provider barrel: the barrel pulls
// in the provider services, which invalidate this cache, and the resulting
// import cycle leaves these schemas undefined at module init.
import {
  GatewayCachedGuardrailsSchema,
  GatewayMetadataSchema,
  GatewayProviderConfigSchema,
  GatewayResolveSpendLimitsSchema,
  GatewayResolveUserGroupsSchema,
  gatewayApiFormats,
} from "@/src/features/ai-gateway/server/provider/registry";
import { GATEWAY_PROVIDER_NAMES } from "@/src/features/ai-gateway/constants/gatewayProviders";
import { GatewayReasoningLevelSchema } from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import { GatewayCachedRateLimitPolicySchema } from "@/src/features/ai-gateway/types/gatewayRateLimit";
import { GatewayVirtualModelStoredConfigSchema } from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import { GATEWAY_VIRTUAL_MODEL_STEP_STRATEGIES } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import {
  GatewayMcpAuthTypeSchema,
  GatewayMcpCapabilitySchema,
  GatewayMcpStoredOAuthConfigSchema,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

const CACHE_PREFIX = "ai-gateway:resolve";

/** invalidatedEntryTtlSeconds outlasts any in-flight resolve that read a key before it was invalidated */
const invalidatedEntryTtlSeconds = 5;

/**
 * Marker for a secret key that no gateway API key matches. Cached like a hit so
 * that a client looping on a bad key cannot generate unbounded Postgres load.
 */
export const GATEWAY_RESOLVE_KEY_NON_EXISTENT = "gateway-key-non-existent";

const GATEWAY_RESOLVE_MCP_SERVER_NON_EXISTENT =
  "gateway-mcp-server-non-existent";

const CachedVirtualModelStepSchema = z.object({
  strategy: z.enum(GATEWAY_VIRTUAL_MODEL_STEP_STRATEGIES),
  targets: z.array(
    z.object({
      connectionId: z.string(),
      model: z.string(),
      weight: z.number(),
      config: GatewayVirtualModelStoredConfigSchema.optional(),
    }),
  ),
});

const CachedVirtualModelSchema = z.object({
  id: z.string(),
  slug: z.string(),
  steps: z.array(CachedVirtualModelStepSchema),
});
export type CachedVirtualModel = z.infer<typeof CachedVirtualModelSchema>;

const CachedRemoteMcpServerSchema = z.object({
  type: z.literal("REMOTE"),
  id: z.string(),
  name: z.string(),
  url: z.string(),
  authType: GatewayMcpAuthTypeSchema,
  authHeaderName: z.string().nullable(),
  authHeaderPrefix: z.string().nullable(),
  oauthConfig: GatewayMcpStoredOAuthConfigSchema.nullable().default(null),
  /** Still encrypted; decrypted only when resolving a request. */
  encryptedCredential: z.string().nullable(),
  disabledCapabilities: z.array(GatewayMcpCapabilitySchema),
  updatedAt: z.number(),
});
export type CachedRemoteMcpServer = z.infer<typeof CachedRemoteMcpServerSchema>;

const CachedVirtualMcpServerSchema = z.object({
  type: z.literal("VIRTUAL"),
  id: z.string(),
  name: z.string(),
  instructions: z.string().nullable(),
  sources: z.array(
    z.object({
      serverId: z.string(),
      serverName: z.string(),
      tools: z.array(z.string()),
    }),
  ),
  updatedAt: z.number(),
});
export type CachedVirtualMcpServer = z.infer<
  typeof CachedVirtualMcpServerSchema
>;

const CachedMcpServerSchema = z.discriminatedUnion("type", [
  CachedRemoteMcpServerSchema,
  CachedVirtualMcpServerSchema,
]);
export type CachedMcpServer = z.infer<typeof CachedMcpServerSchema>;

const CachedMcpUserCredentialSchema = z.object({
  /** Still encrypted, or null when the user has no credential for this server. */
  encryptedCredential: z.string().min(1).nullable(),
});

export const CachedResolveContext = z.object({
  organizationId: z.string(),
  apiKeyId: z.string(),
  userId: z.string().nullable(),
  // Defaulted so entries cached before these fields existed still parse.
  apiKeyName: z.string().nullable().default(null),
  userName: z.string().nullable().default(null),
  userEmail: z.string().nullable().default(null),
  userGroups: GatewayResolveUserGroupsSchema.default([]),
  keyMetadata: GatewayMetadataSchema,
  /**
   * Model patterns of the key; null allows every model the admin enabled.
   * Required, so entries cached before patterns existed are refetched instead
   * of allowing every model.
   */
  keyAllowedModels: z.array(z.string()).nullable(),
  /**
   * Model access policies matching this key; null allows every model.
   * Required so pre-deploy cache entries reload instead of bypassing policies.
   */
  modelAccessPolicies: z
    .array(
      z.object({
        allowedModels: z.array(z.string()),
        onlyPricedModels: z.boolean(),
        allowFastMode: z.boolean(),
        maxReasoningLevel: GatewayReasoningLevelSchema.nullable(),
      }),
    )
    .nullable(),
  /**
   * Required, so entries cached before MCP access policies existed are
   * refetched instead of bypassing MCP access enforcement. Patterns are
   * pre-split into lowercased `includes`/`excludes` on cache miss so
   * `/mcp/resolve` cache hits do zero pattern normalization.
   */
  mcpAccessPolicies: z.array(
    z.object({
      includes: z.array(z.string()),
      excludes: z.array(z.string()),
    }),
  ),
  /**
   * Required, so entries cached before spend limits existed are refetched
   * instead of letting the key spend without its limits.
   */
  spendLimits: GatewayResolveSpendLimitsSchema,
  /**
   * Required, so entries cached before guardrails existed are refetched
   * instead of letting the key skip its guardrails.
   */
  guardrails: GatewayCachedGuardrailsSchema,
  /**
   * Required, so entries cached before rate limits existed are refetched
   * instead of letting the key skip its rate limits.
   */
  rateLimitPolicies: z.array(GatewayCachedRateLimitPolicySchema),
  ingestionProjectId: z.string().nullable(),
  ingestionMode: z.enum(["NONE", "USAGE", "FULL"]).nullable(),
  plan: z.custom<Plan>((value) => plans.includes(value as Plan)),
  rateLimitOverrides: CloudConfigRateLimit,
  connections: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      provider: z.enum(GATEWAY_PROVIDER_NAMES),
      encryptedCredential: z.string(),
      externalId: z.string().nullable().default(null),
      config: GatewayProviderConfigSchema.nullable().default(null),
      baseURL: z.string().nullable().default(null),
      /** Still encrypted; decrypted only when a request resolves to this connection. */
      extraHeaders: z.string().nullable().default(null),
    }),
  ),
});
export type CachedResolveContext = z.infer<typeof CachedResolveContext>;

const CachedResolveEntry = z.union([
  CachedResolveContext,
  z.literal(GATEWAY_RESOLVE_KEY_NON_EXISTENT),
]);

const contextCacheKey = (fastHashedSecretKey: string, apiFormat: string) =>
  createGatewayResolveContextCacheKey(apiFormat, fastHashedSecretKey);

const virtualModelsCacheKey = (organizationId: string) =>
  `${CACHE_PREFIX}:vm:${organizationId}`;

const CachedMcpServerCacheEntrySchema = z.union([
  CachedMcpServerSchema,
  z.literal(GATEWAY_RESOLVE_MCP_SERVER_NON_EXISTENT),
]);

const mcpServerCacheKey = (organizationId: string, name: string) =>
  `${CACHE_PREFIX}:mcp:${organizationId}:${name}`;

const mcpUserCredentialCacheKey = (
  organizationId: string,
  serverId: string,
  serverUpdatedAt: number,
  userId: string,
) =>
  `${CACHE_PREFIX}:mcp-user-cred:${organizationId}:${serverId}:${serverUpdatedAt}:${userId}`;

/**
 * Index of the cache keys written for one organization. Entries are keyed by
 * secret-key hash, which an organization-level change (a new connection, a
 * different ingestion project) cannot enumerate on its own.
 */
const organizationIndexKey = (organizationId: string) =>
  `${CACHE_PREFIX}:org:${organizationId}`;

/**
 * Caches the /resolve lookup. Every failure is swallowed: a Redis outage must
 * degrade the gateway to Postgres reads, never take it down.
 */
export class GatewayResolveCache {
  constructor(private readonly redis: Redis | Cluster | null = defaultRedis) {}

  private get enabled() {
    return (
      this.redis !== null &&
      env.LANGFUSE_AI_GATEWAY_CACHE_RESOLVE_ENABLED === "true"
    );
  }

  async get(params: { fastHashedSecretKey: string; apiFormat: string }) {
    if (!this.enabled) return null;

    try {
      const cached = await this.redis!.get(
        contextCacheKey(params.fastHashedSecretKey, params.apiFormat),
      );
      if (!cached) {
        recordIncrement("langfuse.gateway.resolve.cache_miss", 1);
        return null;
      }

      const entry: unknown = JSON.parse(cached);
      if (entry === apiKeyCacheInvalidated) {
        recordIncrement("langfuse.gateway.resolve.cache_miss", 1);
        return null;
      }
      const parsed = CachedResolveEntry.safeParse(entry);
      if (!parsed.success) {
        // A shape change between deployments must not serve stale garbage.
        await this.redis!.del(
          contextCacheKey(params.fastHashedSecretKey, params.apiFormat),
        );
        recordIncrement("langfuse.gateway.resolve.cache_miss", 1);
        return null;
      }

      if (parsed.data === GATEWAY_RESOLVE_KEY_NON_EXISTENT) {
        recordIncrement("langfuse.gateway.resolve.cache_hit", 1);
        return parsed.data;
      }

      recordIncrement("langfuse.gateway.resolve.cache_hit", 1);
      return parsed.data;
    } catch (error) {
      logger.error("Error reading gateway resolve cache", error);
      return null;
    }
  }

  async set(params: {
    fastHashedSecretKey: string;
    apiFormat: string;
    context: CachedResolveContext | typeof GATEWAY_RESOLVE_KEY_NON_EXISTENT;
    expiresAt?: Date | null;
  }) {
    if (!this.enabled) return;

    const key = contextCacheKey(params.fastHashedSecretKey, params.apiFormat);
    const configuredTtl = env.LANGFUSE_AI_GATEWAY_CACHE_RESOLVE_TTL_SECONDS;
    const now = Date.now();
    const expirationTimestamp = Math.min(
      now + configuredTtl * 1000,
      params.expiresAt?.getTime() ?? Number.POSITIVE_INFINITY,
    );
    if (expirationTimestamp <= now) return;
    try {
      // NX so a stale write cannot replace an invalidated marker
      if (params.context === GATEWAY_RESOLVE_KEY_NON_EXISTENT) {
        await this.redis!.set(
          key,
          JSON.stringify(params.context),
          "PXAT",
          expirationTimestamp,
          "NX",
        );
        return;
      }

      // These keys can live in different Redis Cluster slots, so issue the
      // commands separately instead of wrapping them in one transaction.
      const index = organizationIndexKey(params.context.organizationId);
      await Promise.all([
        this.redis!.set(
          key,
          JSON.stringify(params.context),
          "PXAT",
          expirationTimestamp,
          "NX",
        ),
        this.redis!.sadd(index, key),
        // The index must outlive its entries, otherwise invalidation can miss a
        // cached key that is still live.
        this.redis!.expire(index, configuredTtl * 2),
      ]);
    } catch (error) {
      logger.error("Error writing gateway resolve cache", error);
    }
  }

  async getVirtualModel(params: {
    organizationId: string;
    slug: string;
  }): Promise<
    { hit: true; virtualModel: CachedVirtualModel | null } | { hit: false }
  > {
    if (!this.enabled) return { hit: false };

    const key = virtualModelsCacheKey(params.organizationId);
    try {
      const cached = await this.redis!.get(key);
      if (!cached) return { hit: false };

      const entry: unknown = JSON.parse(cached);
      if (entry === apiKeyCacheInvalidated) return { hit: false };
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        await this.redis!.del(key);
        return { hit: false };
      }
      const record = entry as Record<string, unknown>;
      if (!Object.hasOwn(record, params.slug)) {
        return { hit: true, virtualModel: null };
      }

      const parsed = CachedVirtualModelSchema.safeParse(record[params.slug]);
      if (!parsed.success) {
        await this.redis!.del(key);
        return { hit: false };
      }
      return { hit: true, virtualModel: parsed.data };
    } catch (error) {
      logger.error("Error reading gateway virtual model resolve cache", error);
      return { hit: false };
    }
  }

  async setVirtualModels(params: {
    organizationId: string;
    virtualModels: readonly CachedVirtualModel[];
  }) {
    if (!this.enabled) return;

    const key = virtualModelsCacheKey(params.organizationId);
    const configuredTtl = env.LANGFUSE_AI_GATEWAY_CACHE_RESOLVE_TTL_SECONDS;
    const bySlug: Record<string, CachedVirtualModel> = Object.create(
      null,
    ) as Record<string, CachedVirtualModel>;
    for (const vm of params.virtualModels) {
      bySlug[vm.slug] = vm;
    }
    try {
      // NX so a stale read cannot overwrite an invalidation marker.
      await this.redis!.set(
        key,
        JSON.stringify(bySlug),
        "EX",
        configuredTtl,
        "NX",
      );
    } catch (error) {
      logger.error("Error writing gateway virtual model resolve cache", error);
    }
  }

  async getMcpServer(params: {
    organizationId: string;
    name: string;
  }): Promise<{ hit: false } | { hit: true; server: CachedMcpServer | null }> {
    if (!this.enabled) return { hit: false };

    const key = mcpServerCacheKey(params.organizationId, params.name);
    try {
      const cached = await this.redis!.get(key);
      if (!cached) return { hit: false };

      const entry: unknown = JSON.parse(cached);
      if (entry === apiKeyCacheInvalidated) return { hit: false };

      const parsed = CachedMcpServerCacheEntrySchema.safeParse(entry);
      if (!parsed.success) {
        await this.redis!.del(key);
        return { hit: false };
      }
      return {
        hit: true,
        server:
          parsed.data === GATEWAY_RESOLVE_MCP_SERVER_NON_EXISTENT
            ? null
            : parsed.data,
      };
    } catch (error) {
      logger.error("Error reading gateway MCP server resolve cache", error);
      return { hit: false };
    }
  }

  async setMcpServer(params: {
    organizationId: string;
    name: string;
    server: CachedMcpServer | null;
  }) {
    if (!this.enabled) return;

    const key = mcpServerCacheKey(params.organizationId, params.name);
    const configuredTtl = env.LANGFUSE_AI_GATEWAY_CACHE_RESOLVE_TTL_SECONDS;
    try {
      // Negative entries are invalidated directly by name on create and must
      // not be indexed on the organization set, or unique missing names would
      // grow the index without bound.
      if (params.server === null) {
        await this.redis!.set(
          key,
          JSON.stringify(GATEWAY_RESOLVE_MCP_SERVER_NON_EXISTENT),
          "EX",
          configuredTtl,
          "NX",
        );
        return;
      }

      const index = organizationIndexKey(params.organizationId);
      // NX so a stale read cannot overwrite an invalidation marker.
      await Promise.all([
        this.redis!.set(
          key,
          JSON.stringify(params.server),
          "EX",
          configuredTtl,
          "NX",
        ),
        this.redis!.sadd(index, key),
        this.redis!.expire(index, configuredTtl + invalidatedEntryTtlSeconds),
      ]);
    } catch (error) {
      logger.error("Error writing gateway MCP server resolve cache", error);
    }
  }

  async getMcpUserCredential(params: {
    organizationId: string;
    serverId: string;
    serverUpdatedAt: number;
    userId: string;
  }): Promise<
    { hit: false } | { hit: true; encryptedCredential: string | null }
  > {
    if (!this.enabled) return { hit: false };

    const key = mcpUserCredentialCacheKey(
      params.organizationId,
      params.serverId,
      params.serverUpdatedAt,
      params.userId,
    );
    try {
      const cached = await this.redis!.get(key);
      if (!cached) return { hit: false };

      const entry: unknown = JSON.parse(cached);
      if (entry === apiKeyCacheInvalidated) return { hit: false };

      const parsed = CachedMcpUserCredentialSchema.safeParse(entry);
      if (!parsed.success) {
        await this.redis!.del(key);
        return { hit: false };
      }
      return {
        hit: true,
        encryptedCredential: parsed.data.encryptedCredential,
      };
    } catch (error) {
      logger.error(
        "Error reading gateway MCP user credential resolve cache",
        error,
      );
      return { hit: false };
    }
  }

  async setMcpUserCredential(params: {
    organizationId: string;
    serverId: string;
    serverUpdatedAt: number;
    userId: string;
    encryptedCredential: string | null;
  }) {
    if (!this.enabled) return;

    const key = mcpUserCredentialCacheKey(
      params.organizationId,
      params.serverId,
      params.serverUpdatedAt,
      params.userId,
    );
    const configuredTtl = env.LANGFUSE_AI_GATEWAY_CACHE_RESOLVE_TTL_SECONDS;
    try {
      // Kept outside organizationIndexKey to avoid O(users * servers) set growth;
      // server edits roll to a new key via serverUpdatedAt and credential edits invalidate directly.
      await this.redis!.set(
        key,
        JSON.stringify({ encryptedCredential: params.encryptedCredential }),
        "EX",
        configuredTtl,
        "NX",
      );
    } catch (error) {
      logger.error(
        "Error writing gateway MCP user credential resolve cache",
        error,
      );
    }
  }

  /**
   * Drops every cached resolve context for an organization. Call this after any
   * change that alters what /resolve would answer: connections, credentials,
   * connection status, model access, or the gateway config.
   */
  async invalidateOrganization(organizationId: string) {
    if (!this.enabled) return;

    try {
      const index = organizationIndexKey(organizationId);
      const keys = await this.redis!.smembers(index);
      const mcpKeys = keys.filter((key) =>
        key.startsWith(`${CACHE_PREFIX}:mcp:${organizationId}:`),
      );
      const otherKeys = keys.filter((key) => !mcpKeys.includes(key));
      await Promise.all([
        this.redis!.del(index),
        ...otherKeys.map((key) => this.redis!.del(key)),
        markCacheEntriesInvalidated(
          this.redis!,
          [virtualModelsCacheKey(organizationId), ...mcpKeys],
          invalidatedEntryTtlSeconds,
        ),
      ]);
    } catch (error) {
      logger.error("Error invalidating gateway resolve cache", error);
    }
  }

  /**
   * Unconditionally marks specific MCP server cache entries invalidated so an
   * in-flight cold read cannot populate stale config via `SET ... NX`, without
   * evicting cached LLM inference contexts for the organization.
   */
  async invalidateMcpServers(organizationId: string, names: readonly string[]) {
    if (!this.enabled || names.length === 0) return;

    try {
      const uniqueNames = [...new Set(names)];
      const keys = uniqueNames.map((name) =>
        mcpServerCacheKey(organizationId, name),
      );
      await markCacheEntriesInvalidated(
        this.redis!,
        keys,
        invalidatedEntryTtlSeconds,
      );
    } catch (error) {
      logger.error(
        "Error invalidating gateway MCP server resolve cache",
        error,
      );
    }
  }

  async invalidateMcpUserCredentials(
    organizationId: string,
    serverId: string,
    serverUpdatedAt: number,
    userIds: readonly string[],
  ) {
    if (!this.enabled || userIds.length === 0) return;

    try {
      const uniqueUserIds = [...new Set(userIds)];
      const keys = uniqueUserIds.map((userId) =>
        mcpUserCredentialCacheKey(
          organizationId,
          serverId,
          serverUpdatedAt,
          userId,
        ),
      );
      await markCacheEntriesInvalidated(
        this.redis!,
        keys,
        invalidatedEntryTtlSeconds,
      );
    } catch (error) {
      logger.error(
        "Error invalidating gateway MCP user credential resolve cache",
        error,
      );
    }
  }

  /** invalidateApiKey marks a gateway API key's cached contexts invalidated */
  async invalidateApiKey(fastHashedSecretKey: string) {
    if (!this.enabled) return;

    try {
      const keys = gatewayApiFormats.map((apiFormat) =>
        contextCacheKey(fastHashedSecretKey, apiFormat),
      );
      await markCacheEntriesInvalidated(
        this.redis!,
        keys,
        invalidatedEntryTtlSeconds,
      );
    } catch (error) {
      logger.error("Error invalidating gateway resolve cache", error);
    }
  }
}

export const invalidateGatewayResolveCacheForOrganization = (
  organizationId: string,
) => new GatewayResolveCache().invalidateOrganization(organizationId);

export const invalidateGatewayMcpServerCache = (
  organizationId: string,
  names: readonly string[],
) => new GatewayResolveCache().invalidateMcpServers(organizationId, names);

export const invalidateGatewayMcpUserCredentialCache = (
  organizationId: string,
  serverId: string,
  serverUpdatedAt: number,
  userIds: readonly string[],
) =>
  new GatewayResolveCache().invalidateMcpUserCredentials(
    organizationId,
    serverId,
    serverUpdatedAt,
    userIds,
  );

export const invalidateGatewayResolveCacheForApiKey = (
  fastHashedSecretKey: string,
) => new GatewayResolveCache().invalidateApiKey(fastHashedSecretKey);

/** evictUserGatewayResolveCache drops the cached resolve contexts of the users' keys in orgId after a committed role change */
export async function evictUserGatewayResolveCache(
  prisma: Prisma.TransactionClient,
  p: { orgId: string; userIds: string[] },
): Promise<void> {
  if (p.userIds.length === 0) return;
  const keys = await prisma.apiKey.findMany({
    where: { orgId: p.orgId, userId: { in: p.userIds } },
    select: { fastHashedSecretKey: true },
  });
  // OAuth access tokens act with their user's roles too.
  const grants = await prisma.oAuthGrantOrganization.findMany({
    where: { orgId: p.orgId, userId: { in: p.userIds } },
    select: { grantId: true },
  });
  // Access tokens are stored under the hash the gateway caches them by.
  const tokens =
    grants.length === 0
      ? []
      : await prisma.oidcProviderRecord.findMany({
          where: {
            grantId: { in: grants.map(({ grantId }) => grantId) },
            model: "AccessToken",
          },
          select: { id: true },
        });
  const hashes = [
    ...keys.flatMap(({ fastHashedSecretKey }) => fastHashedSecretKey ?? []),
    ...tokens.map(({ id }) => id),
  ];
  await Promise.all(hashes.map(invalidateGatewayResolveCacheForApiKey));
}
