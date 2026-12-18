import {
  auth as mcpAuth,
  type AuthorizationServerMetadata,
  ClientCredentialsProvider,
  exchangeAuthorization,
  fetchToken,
  type OAuthClientInformationMixed,
  type OAuthDiscoveryState,
  OAuthError,
  type OAuthTokens,
  refreshAuthorization,
  resourceUrlFromServerUrl,
  selectClientAuthMethod,
  validateAuthorizationResponseIssuer,
} from "@modelcontextprotocol/client";
import {
  ForbiddenError,
  InvalidRequestError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { encrypt } from "@langfuse/shared/encryption";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { logger, redis as defaultRedis } from "@langfuse/shared/src/server";
import { randomBytes, timingSafeEqual } from "crypto";
import { z } from "zod/v4";

import { GATEWAY_MCP_OAUTH_CALLBACK_PATH } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { requireGatewayMcpInvoke } from "@/src/features/ai-gateway/server/gatewayAccess";
import {
  GatewayMcpServerRepository,
  type RemovedOAuthCredentialsSnapshot,
} from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerRepository";
import { invalidateGatewayMcpToolsCache } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpToolsCache";
import {
  invalidateGatewayMcpServerCache,
  invalidateGatewayMcpUserCredentialCache,
} from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type {
  GatewayMcpPublicOAuthConfig,
  GatewayMcpStoredOAuthConfig,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { hasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import {
  assertSafeOAuthEndpointUrl,
  buildBaseClientMetadata,
  createOAuthFetch,
  decryptJson,
  defaultStoredOAuthConfig,
  type GatewayMcpOAuthTokenPayload,
  GatewayMcpOAuthTokenPayloadSchema,
  getClientMetadataUrl,
  getOAuthProductUrl,
  isValidPublicCimdUrl,
  isValidUserTokenForServer,
  matchesServerResource,
  PROACTIVE_REFRESH_MAX_BUFFER_MS,
  probeMcpChallenge,
  rethrowOAuthFlowError,
  revokeTokensBestEffort,
  toStoredTokenPayload,
  tryDecrypt,
  type ValidatedOAuthDiscovery,
  validateDiscovery,
  validateResourceUrl,
} from "./gatewayMcpOAuthProtocol";

const OAUTH_STATE_TTL_SECONDS = 10 * 60;
const OAUTH_REFRESH_LOCK_TTL_SECONDS = 15;
const DISCOVERY_TIMEOUT_MS = 10_000;
const TOKEN_TIMEOUT_MS = 10_000;
const RESOLVE_REFRESH_TIMEOUT_MS = 3_500;
const RELEASE_LOCK_LUA = `if redis.call("GET",KEYS[1])==ARGV[1] then return redis.call("DEL",KEYS[1]) end; return 0`;
const DEFAULT_M2M_CACHE_TTL_SECONDS = 300;
const MAX_M2M_CACHE_TTL_SECONDS = 3600;
const M2M_NEGATIVE_CACHE_TTL_SECONDS = 15;
const M2M_NEGATIVE_SENTINEL = "__m2m_mint_error__";

const PendingOAuthStateSchema = z.object({
  v: z.literal(1),
  organizationId: z.string().min(1),
  serverId: z.string().min(1),
  serverUrlOrigin: z.url(),
  userId: z.string().min(1),
  codeVerifier: z.string().min(1),
  redirectUri: z.url(),
  clientId: z.string().min(1),
  scopes: z.string().nullable().default(null),
  browserNonce: z.string().min(1),
  discoveryState: z.object({
    authorizationServerUrl: z.url(),
    resourceMetadataUrl: z.url().optional(),
    resourceMetadata: z.any().optional(),
    authorizationServerMetadata: z.any().optional(),
  }),
});

export type ResolvedOAuthAccessToken =
  | { status: "ready"; accessToken: string }
  | { status: "missing" };

type ResolveOAuthTokenParams = {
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

export class GatewayMcpOAuthService {
  private readonly repo: GatewayMcpServerRepository;

  constructor(prisma: PrismaClient) {
    this.repo = new GatewayMcpServerRepository(prisma);
  }

  static getCallbackUrl(): string {
    return getOAuthProductUrl(GATEWAY_MCP_OAUTH_CALLBACK_PATH);
  }

  static buildClientMetadataDocument() {
    return {
      client_id: getClientMetadataUrl(),
      ...buildBaseClientMetadata(GatewayMcpOAuthService.getCallbackUrl()),
      token_endpoint_auth_method: "none",
    };
  }

  static toPublicOAuthConfig(
    config: GatewayMcpStoredOAuthConfig | null,
  ): GatewayMcpPublicOAuthConfig | null {
    if (!config) return null;
    return {
      registrationMode: config.registrationMode,
      clientId: config.clientId,
      hasClientSecret: config.hasClientSecret,
      scopes: config.scopes,
      tokenUrlOverride: config.tokenUrlOverride,
    };
  }

  async startAuthorization(params: {
    organizationId: string;
    serverId: string;
    session: OrgAuthedContext["session"];
  }): Promise<{
    authorizationUrl: string;
    browserNonce: string;
    state: string;
  }> {
    const server = await this.repo.findByIdWithCredentials({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server) throw new LangfuseNotFoundError("MCP server not found");
    if (
      server.type !== "REMOTE" ||
      !server.url ||
      server.authType !== "OAUTH_USER"
    ) {
      throw new InvalidRequestError("This MCP server does not use OAuth.");
    }
    const serverUrl = server.url;
    requireGatewayMcpInvoke({
      session: params.session,
      orgId: params.organizationId,
    });
    if (!defaultRedis) {
      throw new InvalidRequestError(
        "Redis is required to start OAuth authorization flows.",
      );
    }

    const existing =
      server.oauthConfig ?? defaultStoredOAuthConfig("automatic");
    const existingSecret = tryDecrypt(server.encryptedCredential);
    if (existing.registrationMode === "static" && !existing.clientId) {
      throw new InvalidRequestError(
        "Configure a pre-registered OAuth Client ID in Settings before connecting.",
      );
    }

    const callbackUrl = GatewayMcpOAuthService.getCallbackUrl();
    const cimdUrl = getClientMetadataUrl();
    const fetchFn = createOAuthFetch(DISCOVERY_TIMEOUT_MS);
    const serverOrigin = new URL(serverUrl).origin;
    const challenge = await probeMcpChallenge(serverUrl, fetchFn, serverOrigin);
    const state = randomBytes(32).toString("base64url");
    const browserNonce = randomBytes(32).toString("base64url");

    let discoveryState: OAuthDiscoveryState | undefined;
    let validated: ValidatedOAuthDiscovery | undefined;
    let savedClient: OAuthClientInformationMixed | undefined;
    let codeVerifier = "";
    let authorizationUrl = "";

    try {
      await mcpAuth(
        {
          redirectUrl: callbackUrl,
          clientMetadataUrl: isValidPublicCimdUrl(cimdUrl)
            ? cimdUrl
            : undefined,
          clientMetadata: {
            ...buildBaseClientMetadata(callbackUrl),
            token_endpoint_auth_method: "none",
          },
          state: () => state,
          tokens: () => undefined,
          saveTokens: () => {},
          codeVerifier: () => codeVerifier,
          saveCodeVerifier: (v) => {
            codeVerifier = v;
          },
          redirectToAuthorization: (url) => {
            authorizationUrl = url.toString();
          },
          validateResourceURL: (_url, resource) =>
            Promise.resolve(validateResourceUrl(serverUrl, resource)),
          saveDiscoveryState: async (next) => {
            validated = await validateDiscovery(next, serverUrl);
            discoveryState = next;
          },
          clientInformation: () => {
            if (!existing.clientId) return undefined;
            if (
              existing.registrationMode === "automatic" &&
              existing.resolvedRegistrationType === "cimd" &&
              validated?.asMetadata.client_id_metadata_document_supported !==
                true
            ) {
              return undefined;
            }
            return {
              client_id: existing.clientId,
              ...(existingSecret ? { client_secret: existingSecret } : {}),
              ...(existing.issuer ? { issuer: existing.issuer } : {}),
            };
          },
          ...(existing.registrationMode === "automatic"
            ? {
                saveClientInformation: (info) => {
                  savedClient = info;
                },
              }
            : {}),
        },
        {
          serverUrl,
          resourceMetadataUrl: challenge.resourceMetadataUrl,
          scope: existing.scopes ?? challenge.scope,
          fetchFn,
          forceReauthorization: true,
        },
      );
    } catch (error) {
      rethrowOAuthFlowError(error, existing.issuer);
    }

    if (!validated || !discoveryState || !authorizationUrl || !codeVerifier) {
      throw new InvalidRequestError(
        "Failed to initialize OAuth authorization.",
      );
    }

    const activeClientId = savedClient?.client_id ?? existing.clientId!;
    let resolvedRegistrationType: "static" | "cimd" | "dcr" = "dcr";
    if (existing.registrationMode === "static") {
      resolvedRegistrationType = "static";
    } else if (activeClientId === cimdUrl) {
      resolvedRegistrationType = "cimd";
    }
    let activeSecret: string | null = existingSecret;
    if (resolvedRegistrationType === "cimd") {
      activeSecret = null;
    } else if (savedClient) {
      activeSecret =
        "client_secret" in savedClient
          ? (savedClient.client_secret ?? null)
          : null;
    }
    const isRebind =
      existing.registrationMode === "automatic" &&
      ((Boolean(existing.issuer) &&
        existing.issuer !== validated.asMetadata.issuer) ||
        (Boolean(existing.clientId) && existing.clientId !== activeClientId));

    if (
      isRebind &&
      !hasOrganizationAccess({
        session: params.session,
        organizationId: params.organizationId,
        scope: "gateway:manage",
      })
    ) {
      throw new ForbiddenError(
        "This MCP server's OAuth authorization server changed. Ask an organization admin to reconnect or update the server.",
      );
    }

    const preferredAuthMethod =
      savedClient && "token_endpoint_auth_method" in savedClient
        ? savedClient.token_endpoint_auth_method
        : existing.tokenEndpointAuthMethod;
    const clientAuthInfo = {
      client_id: activeClientId,
      ...(activeSecret ? { client_secret: activeSecret } : {}),
      ...(preferredAuthMethod
        ? { token_endpoint_auth_method: preferredAuthMethod }
        : {}),
    };
    const tokenEndpointAuthMethod = selectClientAuthMethod(
      clientAuthInfo,
      validated.asMetadata.token_endpoint_auth_methods_supported ?? [],
    );
    const revocationEndpointAuthMethod = validated.revocationEndpointAuthMethods
      ? selectClientAuthMethod(
          clientAuthInfo,
          validated.revocationEndpointAuthMethods,
        )
      : tokenEndpointAuthMethod;

    const nextOAuthConfig: GatewayMcpStoredOAuthConfig = {
      ...existing,
      clientId: activeClientId,
      hasClientSecret: Boolean(activeSecret),
      tokenEndpointAuthMethod,
      revocationEndpointAuthMethod,
      resolvedRegistrationType,
      issuer: validated.asMetadata.issuer,
      authorizationEndpoint: validated.asMetadata.authorization_endpoint,
      tokenEndpoint: validated.asMetadata.token_endpoint,
      revocationEndpoint: validated.revocationEndpoint,
      resource: validated.resource,
      authorizationResponseIssParameterSupported:
        validated.asMetadata.authorization_response_iss_parameter_supported ===
        true,
    };

    const shouldWriteSecret =
      Boolean(savedClient) ||
      (resolvedRegistrationType === "cimd" &&
        server.encryptedCredential !== null) ||
      isRebind;
    const configUnchanged =
      !shouldWriteSecret &&
      !isRebind &&
      JSON.stringify(nextOAuthConfig) === JSON.stringify(server.oauthConfig);

    if (!configUnchanged) {
      const { removedUserCredentials } =
        await this.repo.saveOAuthClientRegistration({
          organizationId: params.organizationId,
          serverId: server.id,
          oauthConfig: nextOAuthConfig,
          ...(shouldWriteSecret
            ? {
                encryptedClientSecret: activeSecret
                  ? encrypt(activeSecret)
                  : null,
              }
            : {}),
          clearUserCredentials: isRebind,
        });

      await invalidateGatewayMcpServerCache(params.organizationId, [
        server.name,
      ]);
      await auditLog({
        session: params.session,
        orgId: params.organizationId,
        resourceType: "gatewayMcpServer",
        resourceId: server.id,
        action: isRebind ? "oauthRebind" : "oauthRegister",
        before: { issuer: existing.issuer, clientId: existing.clientId },
        after: {
          issuer: nextOAuthConfig.issuer,
          clientId: nextOAuthConfig.clientId,
          clearedUserCredentialCount: removedUserCredentials.length,
        },
      });

      if (isRebind) {
        this.scheduleRemovedOAuthRevocation({
          oauthConfig: existing,
          encryptedCredential: server.encryptedCredential,
          userEncryptedCredentials: removedUserCredentials,
        });
      }
    }

    await defaultRedis.set(
      `ai-gateway:mcp-oauth:state:${state}`,
      JSON.stringify(
        PendingOAuthStateSchema.parse({
          v: 1,
          organizationId: params.organizationId,
          serverId: server.id,
          serverUrlOrigin: serverOrigin,
          userId: params.session.user.id,
          codeVerifier,
          redirectUri: callbackUrl,
          clientId: activeClientId,
          scopes: existing.scopes ?? null,
          browserNonce,
          discoveryState,
        }),
      ),
      "EX",
      OAUTH_STATE_TTL_SECONDS,
    );

    return { authorizationUrl, browserNonce, state };
  }

  async completeCallback(params: {
    stateParam: string | null;
    codeParam: string | null;
    errorParam: string | null;
    issParam: string | undefined;
    browserNonce: string | null;
    session: OrgAuthedContext["session"];
  }): Promise<{ redirectPath: string }> {
    if (!params.stateParam || !params.browserNonce || !defaultRedis) {
      throw new InvalidRequestError("Missing OAuth state or browser binding.");
    }

    const stateKey = `ai-gateway:mcp-oauth:state:${params.stateParam}`;
    const rawState = await defaultRedis.get(stateKey);
    const pending = parsePendingOAuthState(rawState);
    if (!pending) {
      throw new InvalidRequestError(
        "OAuth authorization state is invalid or expired. Try connecting again.",
      );
    }

    const nonceA = Buffer.from(params.browserNonce, "utf8");
    const nonceB = Buffer.from(pending.browserNonce, "utf8");
    if (nonceA.length !== nonceB.length || !timingSafeEqual(nonceA, nonceB)) {
      throw new InvalidRequestError(
        "OAuth callback did not match the initiating browser session.",
      );
    }
    if (params.session.user.id !== pending.userId) {
      throw new InvalidRequestError(
        "OAuth callback must be completed by the user who started the flow.",
      );
    }
    requireGatewayMcpInvoke({
      session: params.session,
      orgId: pending.organizationId,
    });

    if ((await defaultRedis.del(stateKey)) === 0) {
      throw new InvalidRequestError(
        "OAuth authorization state is invalid or expired. Try connecting again.",
      );
    }

    const expectedIssuer =
      pending.discoveryState.authorizationServerMetadata?.issuer ??
      pending.discoveryState.authorizationServerUrl;
    const issSupported =
      pending.discoveryState.authorizationServerMetadata
        ?.authorization_response_iss_parameter_supported === true;
    const resource = pending.discoveryState.resourceMetadata!.resource;

    const baseRedirectPath = buildGatewayMcpServerPath(
      pending.organizationId,
      pending.serverId,
      { tab: GATEWAY_MCP_DETAIL_TABS.connect },
    );
    const redirect = (query: Record<string, string>) => {
      const url = new URL(baseRedirectPath, "http://langfuse.invalid");
      for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
      return { redirectPath: `${url.pathname}${url.search}` };
    };

    try {
      validateAuthorizationResponseIssuer({
        iss: params.issParam,
        expectedIssuer,
        issParameterSupported: issSupported,
      });
    } catch {
      return redirect({
        oauth_status: "error",
        oauth_error: "issuer_mismatch",
      });
    }
    if (params.errorParam) {
      const code =
        params.errorParam
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, "")
          .slice(0, 64) || "oauth_failed";
      return redirect({ oauth_status: "error", oauth_error: code });
    }
    if (!params.codeParam) {
      return redirect({ oauth_status: "error", oauth_error: "missing_code" });
    }

    const server = await this.repo.findByIdWithCredentials({
      organizationId: pending.organizationId,
      id: pending.serverId,
    });
    const oauthConfig =
      server?.authType === "OAUTH_USER" ? server.oauthConfig : null;
    if (
      !server ||
      server.type !== "REMOTE" ||
      !server.url ||
      !oauthConfig ||
      new URL(server.url).origin !== pending.serverUrlOrigin ||
      !matchesServerResource(resource, server.url) ||
      oauthConfig.clientId !== pending.clientId ||
      oauthConfig.issuer !== expectedIssuer ||
      (oauthConfig.scopes ?? null) !== pending.scopes
    ) {
      return redirect({ oauth_status: "error", oauth_error: "server_changed" });
    }

    const clientSecret = tryDecrypt(server.encryptedCredential);
    let exchanged: OAuthTokens;
    try {
      exchanged = await exchangeAuthorization(expectedIssuer, {
        metadata: pending.discoveryState.authorizationServerMetadata,
        clientInformation: {
          client_id: pending.clientId,
          ...(clientSecret ? { client_secret: clientSecret } : {}),
          ...(oauthConfig.tokenEndpointAuthMethod
            ? {
                token_endpoint_auth_method: oauthConfig.tokenEndpointAuthMethod,
              }
            : {}),
        },
        authorizationCode: params.codeParam,
        iss: params.issParam,
        codeVerifier: pending.codeVerifier,
        redirectUri: pending.redirectUri,
        resource,
        fetchFn: createOAuthFetch(TOKEN_TIMEOUT_MS),
      });
    } catch (error) {
      logger.warn("MCP OAuth token exchange failed", {
        organizationId: pending.organizationId,
        serverId: server.id,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return redirect({
        oauth_status: "error",
        oauth_error: "token_exchange_failed",
      });
    }

    const tokenPayload = toStoredTokenPayload(
      exchanged,
      expectedIssuer,
      resource,
    );
    const saved = await this.repo.upsertUserCredential({
      organizationId: pending.organizationId,
      serverId: server.id,
      userId: pending.userId,
      encryptedCredential: encrypt(JSON.stringify(tokenPayload)),
      displaySecretKey: null,
      expiresAt: tokenPayload.expiresAt
        ? new Date(tokenPayload.expiresAt)
        : null,
    });
    await invalidateUserOAuthCaches(
      pending.organizationId,
      server.id,
      saved.serverUpdatedAt.getTime(),
      pending.userId,
    );
    await auditLog({
      session: { ...params.session, orgId: pending.organizationId },
      orgId: pending.organizationId,
      resourceType: "gatewayMcpUserCredential",
      resourceId: saved.id,
      action: "oauthConnect",
      after: {
        serverId: server.id,
        serverName: server.name,
        userId: pending.userId,
        issuer: expectedIssuer,
      },
    });

    return redirect({ oauth_status: "connected" });
  }

  async resolveBearerHeader(
    params: ResolveOAuthTokenParams,
  ): Promise<{ name: string; value: string } | null> {
    const token = await this.resolveAccessToken(params);
    return token.status === "ready"
      ? { name: "Authorization", value: `Bearer ${token.accessToken}` }
      : null;
  }

  static async invalidateClientCredentialsTokenCache(
    organizationId: string,
    serverId: string,
    updatedAt: number,
  ): Promise<void> {
    if (!defaultRedis) return;
    await defaultRedis
      .del(m2mTokenCacheKey(organizationId, serverId, updatedAt))
      .catch(() => {});
  }

  /**
   * Resolves an M2M `client_credentials` bearer header from the required
   * `tokenUrlOverride`. Distinguishes unconfigured servers (`missing`) from
   * upstream token endpoint failures (`error`), serves unexpired cached tokens
   * immediately on `/resolve` while refreshing off-path, and briefly
   * negative-caches failed mints.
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
    forceRefresh?: boolean;
  }): Promise<
    | { status: "ready"; header: { name: string; value: string } }
    | { status: "missing" }
    | { status: "error"; message: string }
  > {
    const { organizationId, server, isResolvePath, forceRefresh } = params;
    const cfg = server.oauthConfig;
    const tokenEndpoint = cfg?.tokenUrlOverride ?? cfg?.tokenEndpoint ?? null;
    const clientSecret = tryDecrypt(server.encryptedCredential);
    if (!cfg?.clientId || !clientSecret || !tokenEndpoint) {
      return { status: "missing" };
    }

    const cacheKey = m2mTokenCacheKey(
      organizationId,
      server.id,
      server.updatedAt,
    );
    const cached = await readCachedM2mToken(cacheKey, tokenEndpoint);
    if (
      !forceRefresh &&
      cached.status === "hit" &&
      isTokenFresh(cached.token)
    ) {
      return toBearerResult(cached.token.accessToken);
    }

    const timeoutMs = isResolvePath
      ? RESOLVE_REFRESH_TIMEOUT_MS
      : TOKEN_TIMEOUT_MS;
    const lockKey = `ai-gateway:mcp-oauth:m2m-lock:${organizationId}:${server.id}:${server.updatedAt}`;
    const mintParams = {
      organizationId,
      serverId: server.id,
      serverUrl: server.url,
      cfg,
      clientId: cfg.clientId,
      clientSecret,
      tokenEndpoint,
      cacheKey,
      timeoutMs,
    };

    // On /resolve, never stall on proactive refresh when an unexpired token is already cached.
    if (isResolvePath && cached.status === "hit" && isUnexpired(cached.token)) {
      withRefreshLock(
        lockKey,
        () => mintClientCredentialsToken(mintParams),
        async () => null,
      ).catch(() => {});
      return toBearerResult(cached.token.accessToken);
    }

    if (isResolvePath && cached.status === "negative") {
      return {
        status: "error",
        message:
          "Failed to obtain OAuth access token from the configured Token URL. Check Client ID, Client secret, and Token URL in Settings.",
      };
    }

    const fallbackToken =
      cached.status === "hit" && isUnexpired(cached.token)
        ? cached.token.accessToken
        : null;
    const minted = await withRefreshLock(
      lockKey,
      async () => {
        if (!forceRefresh) {
          const again = await readCachedM2mToken(cacheKey, tokenEndpoint);
          if (again.status === "hit" && isTokenFresh(again.token)) {
            return again.token.accessToken;
          }
        }
        return (await mintClientCredentialsToken(mintParams)) ?? fallbackToken;
      },
      () => waitForM2mToken(cacheKey, tokenEndpoint, timeoutMs, fallbackToken),
    );

    return minted
      ? toBearerResult(minted)
      : {
          status: "error",
          message:
            "Failed to obtain OAuth access token from the configured Token URL. Check Client ID, Client secret, and Token URL in Settings.",
        };
  }

  async resolveAccessToken(
    params: ResolveOAuthTokenParams,
  ): Promise<ResolvedOAuthAccessToken> {
    const current = decryptJson(
      params.userEncryptedCredential,
      GatewayMcpOAuthTokenPayloadSchema,
    );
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
        for (let attempt = 0; attempt < 4; attempt++) {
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
          if (isTokenFresh(reloaded.token) || attempt === 3) {
            return toTokenResult(reloaded.token);
          }
        }
        return { status: "missing" };
      },
    );
  }

  scheduleRemovedOAuthRevocation(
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
      .map((enc) => decryptJson(enc, GatewayMcpOAuthTokenPayloadSchema))
      .filter(
        (t): t is GatewayMcpOAuthTokenPayload =>
          t !== null &&
          (!oauthConfig.issuer || t.issuer === oauthConfig.issuer),
      );
    if (tokens.length === 0) return;

    revokeTokensBestEffort(
      oauthConfig,
      tryDecrypt(removedOAuth.encryptedCredential),
      tokens,
    ).catch((error) => {
      logger.warn("Background MCP OAuth token revocation failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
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
    if (
      !server ||
      server.type !== "REMOTE" ||
      !server.url ||
      server.authType !== "OAUTH_USER" ||
      !server.oauthConfig
    ) {
      return null;
    }
    const encryptedCredential = await this.repo.findUserEncryptedCredential({
      organizationId: params.organizationId,
      serverId: params.serverId,
      userId: params.userId,
    });
    return {
      server: { ...server, url: server.url },
      oauthConfig: server.oauthConfig,
      clientSecret: tryDecrypt(server.encryptedCredential),
      encryptedCredential,
      token: decryptJson(
        encryptedCredential,
        GatewayMcpOAuthTokenPayloadSchema,
      ),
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
      !latest.encryptedCredential ||
      !isValidUserTokenForServer(
        latest.token,
        latest.oauthConfig,
        latest.server.url,
      )
    ) {
      return { status: "missing" };
    }
    const {
      oauthConfig,
      token,
      encryptedCredential: previousEncrypted,
    } = latest;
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
    const metadata: AuthorizationServerMetadata = {
      issuer,
      authorization_endpoint: oauthConfig.tokenEndpoint,
      token_endpoint: oauthConfig.tokenEndpoint,
      response_types_supported: ["code"],
      token_endpoint_auth_methods_supported: [
        oauthConfig.tokenEndpointAuthMethod ?? "none",
      ],
      authorization_response_iss_parameter_supported:
        oauthConfig.authorizationResponseIssParameterSupported,
    };

    try {
      const refreshed = await refreshAuthorization(issuer, {
        metadata,
        clientInformation: {
          client_id: oauthConfig.clientId,
          ...(latest.clientSecret
            ? { client_secret: latest.clientSecret }
            : {}),
          ...(oauthConfig.tokenEndpointAuthMethod
            ? {
                token_endpoint_auth_method: oauthConfig.tokenEndpointAuthMethod,
              }
            : {}),
        },
        refreshToken: token.refreshToken,
        resource: token.resource,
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
      const nextEncryptedCredential = encrypt(JSON.stringify(nextToken));
      const { updated, serverUpdatedAt } =
        await this.repo.updateUserCredentialIfUnchanged({
          organizationId,
          serverId,
          userId,
          expectedEncryptedCredential: previousEncrypted,
          encryptedCredential: nextEncryptedCredential,
          displaySecretKey: null,
          expiresAt: nextToken.expiresAt ? new Date(nextToken.expiresAt) : null,
        });
      if (!updated) {
        const reloaded = await this.loadUserTokenContext({
          organizationId,
          serverId,
          userId,
        });
        const hasLiveCredential = Boolean(reloaded?.encryptedCredential);
        const accessTokenToRevoke =
          nextToken.accessToken !== token.accessToken &&
          nextToken.accessToken !== reloaded?.token?.accessToken
            ? nextToken.accessToken
            : null;
        const refreshTokenToRevoke =
          nextToken.refreshToken &&
          (!hasLiveCredential ||
            (nextToken.refreshToken !== token.refreshToken &&
              nextToken.refreshToken !== reloaded?.token?.refreshToken))
            ? nextToken.refreshToken
            : null;
        if (accessTokenToRevoke || refreshTokenToRevoke) {
          revokeTokensBestEffort(oauthConfig, latest.clientSecret, [
            {
              ...nextToken,
              accessToken: accessTokenToRevoke ?? "",
              expiresAt: accessTokenToRevoke ? nextToken.expiresAt : 0,
              refreshToken: refreshTokenToRevoke,
            },
          ]).catch((revokeError) => {
            logger.warn("Background MCP OAuth token revocation failed", {
              error:
                revokeError instanceof Error
                  ? revokeError.message
                  : String(revokeError),
            });
          });
        }
        if (
          reloaded?.token &&
          isValidUserTokenForServer(
            reloaded.token,
            reloaded.oauthConfig,
            reloaded.server.url,
          )
        ) {
          return toTokenResult(reloaded.token);
        }
        return { status: "missing" };
      }
      await invalidateGatewayMcpUserCredentialCache(
        organizationId,
        serverId,
        updatedAt,
        [userId],
      );
      const latestUpdatedAt = serverUpdatedAt?.getTime();
      if (latestUpdatedAt && latestUpdatedAt !== updatedAt) {
        await invalidateGatewayMcpUserCredentialCache(
          organizationId,
          serverId,
          latestUpdatedAt,
          [userId],
        );
      }
      return toTokenResult(nextToken);
    } catch (error) {
      if (error instanceof OAuthError && error.code === "invalid_grant") {
        logger.warn("Upstream MCP OAuth refresh grant permanently rejected", {
          organizationId,
          serverId,
          errorCode: error.code,
        });
        const deleted = await this.repo.deleteUserCredentialIfUnchanged({
          organizationId,
          serverId,
          userId,
          expectedEncryptedCredential: previousEncrypted,
        });
        if (!deleted) {
          const reloaded = await this.loadUserTokenContext({
            organizationId,
            serverId,
            userId,
          });
          if (
            reloaded?.token &&
            isValidUserTokenForServer(
              reloaded.token,
              reloaded.oauthConfig,
              reloaded.server.url,
            )
          ) {
            return toTokenResult(reloaded.token);
          }
          return { status: "missing" };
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

function parsePendingOAuthState(
  rawState: string | null,
): z.infer<typeof PendingOAuthStateSchema> | null {
  if (typeof rawState !== "string") return null;
  try {
    const parsed = PendingOAuthStateSchema.safeParse(JSON.parse(rawState));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function isTokenFresh(token: GatewayMcpOAuthTokenPayload): boolean {
  const now = Date.now();
  if (token.expiresAt !== null && now >= token.expiresAt) return false;
  if (token.refreshAt != null) return now < token.refreshAt;
  if (token.expiresAt === null) return true;
  return now + PROACTIVE_REFRESH_MAX_BUFFER_MS < token.expiresAt;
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
  if (!token || (token.expiresAt !== null && token.expiresAt <= Date.now())) {
    return { status: "missing" };
  }
  return { status: "ready", accessToken: token.accessToken };
}
function isUnexpired(token: GatewayMcpOAuthTokenPayload): boolean {
  return token.expiresAt === null || token.expiresAt > Date.now();
}

function toBearerResult(accessToken: string) {
  return {
    status: "ready" as const,
    header: { name: "Authorization", value: `Bearer ${accessToken}` },
  };
}

async function readCachedM2mToken(
  cacheKey: string,
  tokenEndpoint: string,
): Promise<
  | { status: "hit"; token: GatewayMcpOAuthTokenPayload }
  | { status: "negative" }
  | { status: "miss" }
> {
  if (!defaultRedis) return { status: "miss" };
  const raw = await defaultRedis.get(cacheKey).catch(() => null);
  if (!raw) return { status: "miss" };
  if (raw === M2M_NEGATIVE_SENTINEL) return { status: "negative" };
  const token = decryptJson(raw, GatewayMcpOAuthTokenPayloadSchema);
  return token && token.issuer === tokenEndpoint
    ? { status: "hit", token }
    : { status: "miss" };
}

function m2mTokenCacheKey(
  organizationId: string,
  serverId: string,
  updatedAt: number,
): string {
  return `ai-gateway:mcp-oauth:m2m-token:${organizationId}:${serverId}:${updatedAt}`;
}

async function mintClientCredentialsToken(params: {
  organizationId: string;
  serverId: string;
  serverUrl: string;
  cfg: GatewayMcpStoredOAuthConfig;
  clientId: string;
  clientSecret: string;
  tokenEndpoint: string;
  cacheKey: string;
  timeoutMs: number;
}): Promise<string | null> {
  try {
    await assertSafeOAuthEndpointUrl(
      params.tokenEndpoint,
      "Token URL",
      "OAuth",
    );
    const fetchFn = createOAuthFetch(params.timeoutMs);
    const resource = resourceUrlFromServerUrl(params.serverUrl).toString();
    const provider = new ClientCredentialsProvider({
      clientId: params.clientId,
      clientSecret: params.clientSecret,
      expectedIssuer: params.tokenEndpoint,
      scope: params.cfg.scopes ?? undefined,
    });
    let authMethod =
      params.cfg.tokenEndpointAuthMethod ?? "client_secret_basic";
    let triedPostFallback = Boolean(params.cfg.tokenEndpointAuthMethod);
    let includeResource = true;
    let triedWithoutResource = false;
    let tokens: OAuthTokens;

    for (;;) {
      const metadata: AuthorizationServerMetadata = {
        issuer: params.tokenEndpoint,
        authorization_endpoint: params.tokenEndpoint,
        token_endpoint: params.tokenEndpoint,
        response_types_supported: ["code"],
        token_endpoint_auth_methods_supported: [authMethod],
      };
      try {
        tokens = await fetchToken(provider, params.tokenEndpoint, {
          metadata,
          ...(includeResource ? { resource } : {}),
          scope: params.cfg.scopes ?? undefined,
          fetchFn,
        });
        break;
      } catch (error) {
        if (
          error instanceof OAuthError &&
          error.code === "invalid_client" &&
          !triedPostFallback
        ) {
          triedPostFallback = true;
          authMethod = "client_secret_post";
          continue;
        }
        if (
          error instanceof OAuthError &&
          (error.code === "invalid_request" ||
            error.code === "invalid_target") &&
          !triedWithoutResource
        ) {
          triedWithoutResource = true;
          includeResource = false;
          continue;
        }
        throw error;
      }
    }

    const payload = toStoredTokenPayload(
      tokens,
      params.tokenEndpoint,
      resource,
    );
    if (!isUnexpired(payload)) {
      throw new InvalidRequestError(
        "Upstream authorization server returned an expired OAuth access token.",
      );
    }
    const now = Date.now();
    const ttlSeconds = payload.expiresAt
      ? Math.min(
          MAX_M2M_CACHE_TTL_SECONDS,
          Math.max(1, Math.floor((payload.expiresAt - now) / 1000)),
        )
      : DEFAULT_M2M_CACHE_TTL_SECONDS;
    const ttlMs = ttlSeconds * 1000;
    const cacheRefreshAt =
      now +
      ttlMs -
      Math.min(PROACTIVE_REFRESH_MAX_BUFFER_MS, Math.floor(ttlMs / 2));
    const cachedPayload: GatewayMcpOAuthTokenPayload = {
      ...payload,
      refreshAt:
        payload.refreshAt != null
          ? Math.min(payload.refreshAt, cacheRefreshAt)
          : cacheRefreshAt,
    };
    if (defaultRedis && ttlSeconds > 0) {
      await defaultRedis
        .set(
          params.cacheKey,
          encrypt(JSON.stringify(cachedPayload)),
          "EX",
          ttlSeconds,
        )
        .catch(() => {});
    }
    return payload.accessToken;
  } catch (error) {
    logger.warn("Upstream MCP OAuth client_credentials request failed", {
      organizationId: params.organizationId,
      serverId: params.serverId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    if (defaultRedis) {
      // NX avoids overwriting an existing unexpired cached token during a failed proactive refresh.
      await defaultRedis
        .set(
          params.cacheKey,
          M2M_NEGATIVE_SENTINEL,
          "EX",
          M2M_NEGATIVE_CACHE_TTL_SECONDS,
          "NX",
        )
        .catch(() => {});
    }
    return null;
  }
}

async function waitForM2mToken(
  cacheKey: string,
  tokenEndpoint: string,
  timeoutMs: number,
  fallbackToken: string | null,
): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
    const waited = await readCachedM2mToken(cacheKey, tokenEndpoint);
    if (waited.status === "hit" && isUnexpired(waited.token)) {
      return waited.token.accessToken;
    }
    if (waited.status === "negative") return fallbackToken;
  }
  return fallbackToken;
}
