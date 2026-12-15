import {
  type AuthorizationServerMetadata,
  ClientCredentialsProvider,
  fetchToken,
  OAuthError,
  refreshAuthorization,
  resourceUrlFromServerUrl,
} from "@modelcontextprotocol/client";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { logger, redis as defaultRedis } from "@langfuse/shared/src/server";
import { randomBytes } from "crypto";

import {
  GatewayMcpServerRepository,
  type RemovedOAuthCredentialsSnapshot,
} from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerRepository";
import { GatewayMcpUserCredentialRepository } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpUserCredentialRepository";
import { invalidateGatewayMcpToolsCache } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpToolCatalogService";
import { invalidateGatewayMcpUserCredentialCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type { GatewayMcpStoredOAuthConfig } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import {
  assertSafeOAuthEndpointUrl,
  buildClientInfo,
  createOAuthFetch,
  decryptOAuthClientSecret,
  decryptUserOAuthToken,
  encryptUserOAuthToken,
  type GatewayMcpOAuthTokenPayload,
  isValidUserTokenForServer,
  PROACTIVE_REFRESH_MAX_BUFFER_MS,
  revokeTokensBestEffort,
  toStoredTokenPayload,
} from "./gatewayMcpOAuthProtocol";

const OAUTH_REFRESH_LOCK_TTL_SECONDS = 15;
const TOKEN_TIMEOUT_MS = 10_000;
const RESOLVE_REFRESH_TIMEOUT_MS = 3_500;
const DEFAULT_M2M_CACHE_TTL_SECONDS = 300;
const RELEASE_LOCK_LUA = `if redis.call("GET",KEYS[1])==ARGV[1] then return redis.call("DEL",KEYS[1]) end; return 0`;

export type ResolvedOAuthAccessToken =
  | { status: "ready"; accessToken: string }
  | { status: "missing" };

export type ResolveOAuthTokenParams = {
  organizationId: string;
  server: {
    id: string;
    url: string;
    oauthConfig: GatewayMcpStoredOAuthConfig | null;
  };
  userId: string;
  userEncryptedCredential: string | null;
  isResolvePath: boolean;
};

export function scheduleRemovedOAuthRevocation(
  removedOAuth: RemovedOAuthCredentialsSnapshot | null,
): void {
  if (
    !removedOAuth?.oauthConfig ||
    removedOAuth.userEncryptedCredentials.length === 0
  ) {
    return;
  }
  const { oauthConfig } = removedOAuth;
  const tokens = removedOAuth.userEncryptedCredentials
    .map(decryptUserOAuthToken)
    .filter(
      (t): t is GatewayMcpOAuthTokenPayload =>
        t !== null && (!oauthConfig.issuer || t.issuer === oauthConfig.issuer),
    );
  if (tokens.length === 0) return;

  revokeTokensBestEffort(
    oauthConfig,
    decryptOAuthClientSecret(removedOAuth.encryptedCredential),
    tokens,
  ).catch((error) => {
    logger.warn("Background MCP OAuth token revocation failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  });
}

export class GatewayMcpOAuthTokenService {
  private readonly repo: GatewayMcpServerRepository;
  private readonly credentialRepo: GatewayMcpUserCredentialRepository;

  constructor(prisma: PrismaClient) {
    this.repo = new GatewayMcpServerRepository(prisma);
    this.credentialRepo = new GatewayMcpUserCredentialRepository(prisma);
  }

  async resolveBearerHeader(
    params: ResolveOAuthTokenParams,
  ): Promise<{ name: string; value: string } | null> {
    const token = await this.resolveAccessToken(params);
    return token.status === "ready"
      ? { name: "Authorization", value: `Bearer ${token.accessToken}` }
      : null;
  }

  /**
   * Mints and caches an M2M `client_credentials` access token using the
   * server's required `tokenUrlOverride`. Never performs runtime discovery or
   * DB writes.
   */
  async resolveClientCredentialsBearerHeader(params: {
    organizationId: string;
    server: {
      id: string;
      url: string;
      oauthConfig: GatewayMcpStoredOAuthConfig | null;
      encryptedCredential: string | null;
      updatedAt: number;
    };
    isResolvePath: boolean;
  }): Promise<{ name: string; value: string } | null> {
    const { organizationId, server, isResolvePath } = params;
    const cfg = server.oauthConfig;
    const tokenEndpoint = cfg?.tokenUrlOverride ?? cfg?.tokenEndpoint ?? null;
    const clientSecret = decryptOAuthClientSecret(server.encryptedCredential);
    if (!cfg?.clientId || !clientSecret || !tokenEndpoint) return null;

    const cacheKey = `ai-gateway:mcp-oauth:m2m-token:${organizationId}:${server.id}:${server.updatedAt}`;
    const readCached =
      async (): Promise<GatewayMcpOAuthTokenPayload | null> => {
        if (!defaultRedis) return null;
        const raw = await defaultRedis.get(cacheKey).catch(() => null);
        const token = decryptUserOAuthToken(raw);
        return token && token.issuer === tokenEndpoint ? token : null;
      };

    const cached = await readCached();
    if (cached && isTokenFresh(cached)) {
      return { name: "Authorization", value: `Bearer ${cached.accessToken}` };
    }

    const timeoutMs = isResolvePath
      ? RESOLVE_REFRESH_TIMEOUT_MS
      : TOKEN_TIMEOUT_MS;
    const lockKey = `ai-gateway:mcp-oauth:m2m-lock:${organizationId}:${server.id}`;
    const minted = await withRefreshLock(
      lockKey,
      async () => {
        const again = await readCached();
        if (again && isTokenFresh(again)) return again.accessToken;

        try {
          await assertSafeOAuthEndpointUrl(tokenEndpoint, "token_endpoint");
          const fetchFn = createOAuthFetch(timeoutMs);
          const resource = resourceUrlFromServerUrl(server.url).toString();
          const authMethods = cfg.tokenEndpointAuthMethod
            ? [cfg.tokenEndpointAuthMethod]
            : ["client_secret_basic", "client_secret_post"];
          const provider = new ClientCredentialsProvider({
            clientId: cfg.clientId!,
            clientSecret,
            expectedIssuer: tokenEndpoint,
            scope: cfg.scopes ?? undefined,
          });
          const tokens = await fetchToken(provider, tokenEndpoint, {
            metadata: buildTokenMetadata(
              tokenEndpoint,
              tokenEndpoint,
              authMethods,
              false,
            ),
            resource: new URL(resource),
            scope: cfg.scopes ?? undefined,
            fetchFn,
          });
          const payload = toStoredTokenPayload(tokens, tokenEndpoint, resource);
          const ttlSeconds = payload.expiresAt
            ? Math.max(1, Math.floor((payload.expiresAt - Date.now()) / 1000))
            : DEFAULT_M2M_CACHE_TTL_SECONDS;
          if (defaultRedis && ttlSeconds > 0) {
            await defaultRedis
              .set(cacheKey, encryptUserOAuthToken(payload), "EX", ttlSeconds)
              .catch(() => {});
          }
          return payload.accessToken;
        } catch (error) {
          logger.warn("Upstream MCP OAuth client_credentials request failed", {
            organizationId,
            serverId: server.id,
            errorName: error instanceof Error ? error.name : "UnknownError",
          });
          return cached && isUnexpired(cached) ? cached.accessToken : null;
        }
      },
      async () => {
        await new Promise((r) => setTimeout(r, 400));
        const waited = await readCached();
        if (waited && isUnexpired(waited)) return waited.accessToken;
        return cached && isUnexpired(cached) ? cached.accessToken : null;
      },
    );

    return minted ? { name: "Authorization", value: `Bearer ${minted}` } : null;
  }

  async resolveAccessToken(
    params: ResolveOAuthTokenParams,
  ): Promise<ResolvedOAuthAccessToken> {
    const current = decryptUserOAuthToken(params.userEncryptedCredential);
    const cfg = params.server.oauthConfig;
    if (!isValidUserTokenForServer(current, cfg, params.server.url)) {
      return { status: "missing" };
    }
    if (!canRefreshToken(current, cfg!)) return toTokenResult(current);

    const lockKey = `ai-gateway:mcp-oauth:refresh-lock:${params.organizationId}:${params.server.id}:u:${params.userId}`;
    return withRefreshLock(
      lockKey,
      () => this.performTokenRefresh(params),
      async () => {
        await new Promise((r) => setTimeout(r, 400));
        const reloaded = await this.loadUserTokenContext({
          organizationId: params.organizationId,
          serverId: params.server.id,
          userId: params.userId,
        });
        if (
          !reloaded ||
          !isValidUserTokenForServer(
            reloaded.token,
            reloaded.oauthConfig,
            reloaded.server.url,
          )
        ) {
          return { status: "missing" };
        }
        return toTokenResult(reloaded.token);
      },
    );
  }

  private async loadUserTokenContext(params: {
    organizationId: string;
    serverId: string;
    userId: string;
  }) {
    const server = await this.repo.findByIdWithCredentials({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server || server.authType !== "OAUTH_USER" || !server.oauthConfig) {
      return null;
    }
    const encryptedCredential =
      await this.credentialRepo.findEncryptedCredential({
        organizationId: params.organizationId,
        serverId: params.serverId,
        userId: params.userId,
      });
    return {
      server,
      oauthConfig: server.oauthConfig,
      clientSecret: decryptOAuthClientSecret(server.encryptedCredential),
      encryptedCredential,
      token: decryptUserOAuthToken(encryptedCredential),
    };
  }

  private async performTokenRefresh(
    params: ResolveOAuthTokenParams,
  ): Promise<ResolvedOAuthAccessToken> {
    const { organizationId, userId, isResolvePath } = params;
    const serverId = params.server.id;
    const latest = await this.loadUserTokenContext({
      organizationId,
      serverId,
      userId,
    });
    if (
      !latest ||
      !isValidUserTokenForServer(
        latest.token,
        latest.oauthConfig,
        latest.server.url,
      )
    ) {
      return { status: "missing" };
    }
    const { oauthConfig, token } = latest;
    const issuer = oauthConfig.issuer!;
    if (
      !canRefreshToken(token, oauthConfig) ||
      !token.refreshToken ||
      !oauthConfig.tokenEndpoint ||
      !oauthConfig.clientId
    ) {
      return toTokenResult(token);
    }

    const updatedAt = latest.server.updatedAt.getTime();
    const metadata = buildTokenMetadata(
      issuer,
      oauthConfig.tokenEndpoint,
      [oauthConfig.tokenEndpointAuthMethod ?? "none"],
      oauthConfig.authorizationResponseIssParameterSupported,
    );

    try {
      const refreshed = await refreshAuthorization(issuer, {
        metadata,
        clientInformation: buildClientInfo(
          oauthConfig.clientId,
          latest.clientSecret,
        ),
        refreshToken: token.refreshToken,
        ...(oauthConfig.scopes ? { scope: oauthConfig.scopes } : {}),
        resource: new URL(token.resource),
        fetchFn: createOAuthFetch(
          isResolvePath ? RESOLVE_REFRESH_TIMEOUT_MS : TOKEN_TIMEOUT_MS,
        ),
      });
      const nextToken = toStoredTokenPayload(
        refreshed,
        issuer,
        token.resource,
        token.refreshToken,
      );
      if (!latest.encryptedCredential) {
        return { status: "missing" };
      }
      const persisted = await this.credentialRepo.updateIfMatches({
        organizationId,
        serverId,
        userId,
        previousEncryptedCredential: latest.encryptedCredential,
        encryptedCredential: encryptUserOAuthToken(nextToken),
        expiresAt: nextToken.expiresAt ? new Date(nextToken.expiresAt) : null,
      });
      if (!persisted) {
        revokeTokensBestEffort(oauthConfig, latest.clientSecret, [
          nextToken,
        ]).catch(() => {});
        await invalidateUserOAuthCaches(
          organizationId,
          serverId,
          updatedAt,
          userId,
        );
        return { status: "missing" };
      }
      await invalidateGatewayMcpUserCredentialCache(
        organizationId,
        serverId,
        updatedAt,
        [userId],
      );
      return { status: "ready", accessToken: nextToken.accessToken };
    } catch (error) {
      if (error instanceof OAuthError && error.code === "invalid_grant") {
        logger.warn("Upstream MCP OAuth refresh grant permanently rejected", {
          organizationId,
          serverId,
          errorCode: error.code,
        });
        if (latest.encryptedCredential) {
          const deleted = await this.credentialRepo.deleteIfMatches({
            organizationId,
            serverId,
            userId,
            previousEncryptedCredential: latest.encryptedCredential,
          });
          if (!deleted) {
            const reloaded = await this.loadUserTokenContext({
              organizationId,
              serverId,
              userId,
            });
            if (
              !reloaded ||
              !isValidUserTokenForServer(
                reloaded.token,
                reloaded.oauthConfig,
                reloaded.server.url,
              )
            ) {
              return { status: "missing" };
            }
            return toTokenResult(reloaded.token);
          }
        }
        await invalidateUserOAuthCaches(
          organizationId,
          serverId,
          updatedAt,
          userId,
        );
        return { status: "missing" };
      }
      logger.warn("Upstream MCP OAuth refresh failed without revoking grant", {
        organizationId,
        serverId,
        errorCode: error instanceof OAuthError ? error.code : undefined,
      });
      return toTokenResult(token);
    }
  }
}

async function withRefreshLock<T>(
  lockKey: string,
  run: () => Promise<T>,
  onContended: () => Promise<T>,
): Promise<T> {
  if (!defaultRedis) return run();
  const lockToken = randomBytes(16).toString("hex");
  const acquired = await defaultRedis
    .set(lockKey, lockToken, "EX", OAUTH_REFRESH_LOCK_TTL_SECONDS, "NX")
    .catch(() => "OK");
  if (acquired !== "OK") return onContended();
  try {
    return await run();
  } finally {
    await defaultRedis
      .eval(RELEASE_LOCK_LUA, 1, lockKey, lockToken)
      .catch(() => {});
  }
}

async function invalidateUserOAuthCaches(
  organizationId: string,
  serverId: string,
  updatedAt: number,
  userId: string,
): Promise<void> {
  await Promise.all([
    invalidateGatewayMcpUserCredentialCache(
      organizationId,
      serverId,
      updatedAt,
      [userId],
    ),
    invalidateGatewayMcpToolsCache(organizationId, serverId, updatedAt, {
      userId,
    }),
  ]);
}

function buildTokenMetadata(
  issuer: string,
  tokenEndpoint: string,
  authMethods: string[],
  issSupported: boolean,
): AuthorizationServerMetadata {
  return {
    issuer,
    authorization_endpoint: tokenEndpoint,
    token_endpoint: tokenEndpoint,
    response_types_supported: ["code"],
    token_endpoint_auth_methods_supported: authMethods,
    authorization_response_iss_parameter_supported: issSupported,
  };
}

function isUnexpired(token: GatewayMcpOAuthTokenPayload): boolean {
  return token.expiresAt === null || token.expiresAt > Date.now();
}

function isTokenFresh(token: GatewayMcpOAuthTokenPayload): boolean {
  if (token.refreshAt != null) return Date.now() < token.refreshAt;
  if (token.expiresAt === null) return true;
  return Date.now() + PROACTIVE_REFRESH_MAX_BUFFER_MS < token.expiresAt;
}

function canRefreshToken(
  token: GatewayMcpOAuthTokenPayload,
  cfg: GatewayMcpStoredOAuthConfig,
): boolean {
  return Boolean(
    !isTokenFresh(token) &&
    token.refreshToken &&
    cfg.tokenEndpoint &&
    cfg.clientId,
  );
}

function toTokenResult(
  token: GatewayMcpOAuthTokenPayload | null,
): ResolvedOAuthAccessToken {
  if (!token || !isUnexpired(token)) return { status: "missing" };
  return { status: "ready", accessToken: token.accessToken };
}
