import { randomBytes, timingSafeEqual } from "node:crypto";

import {
  auth as mcpAuth,
  checkResourceAllowed,
  ClientCredentialsProvider,
  discoverOAuthServerInfo,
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
import { InvalidRequestError, LangfuseNotFoundError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { logger, redis as defaultRedis } from "@langfuse/shared/src/server";
import { z } from "zod/v4";

import {
  GATEWAY_MCP_OAUTH_CALLBACK_PATH,
  GATEWAY_MCP_OAUTH_CLIENT_METADATA_PATH,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { requireGatewayMcpInvoke } from "@/src/features/ai-gateway/server/gatewayAccess";
import {
  GatewayMcpServerRepository,
  type RemovedOAuthCredentialsSnapshot,
} from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerRepository";
import { invalidateGatewayMcpToolsCache } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpToolCatalogService";
import {
  invalidateGatewayMcpServerCache,
  invalidateGatewayMcpUserCredentialCache,
} from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type {
  GatewayMcpPublicOAuthConfig,
  GatewayMcpStoredOAuthConfig,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import { getProductBaseUrl } from "@/src/utils/base-url";
import {
  buildBaseClientMetadata,
  buildClientInfo,
  createOAuthFetch,
  decryptOAuthClientSecret,
  decryptUserOAuthToken,
  defaultStoredOAuthConfig,
  encryptOAuthClientSecret,
  encryptUserOAuthToken,
  type GatewayMcpOAuthTokenPayload,
  isValidPublicCimdUrl,
  probeMcpChallenge,
  rethrowOAuthFlowError,
  revokeTokensBestEffort,
  toStoredTokenPayload,
  validateDiscovery,
  type ValidatedOAuthDiscovery,
  validateResourceUrl,
} from "./gatewayMcpOAuthProtocol";

const OAUTH_STATE_TTL_SECONDS = 10 * 60;
const OAUTH_REFRESH_LOCK_TTL_SECONDS = 10;
const OAUTH_PROACTIVE_REFRESH_BUFFER_MS = 60_000;
const DISCOVERY_TIMEOUT_MS = 10_000;
const TOKEN_TIMEOUT_MS = 10_000;
const RESOLVE_REFRESH_TIMEOUT_MS = 3_500;

const GATEWAY_MCP_FLOW_COOKIE_NAME = "lf_gw_mcp_flow";

const CONSUME_STATE_LUA = `local v=redis.call("GET",KEYS[1]); if v then redis.call("DEL",KEYS[1]) end; return v`;
const RELEASE_LOCK_LUA = `if redis.call("GET",KEYS[1])==ARGV[1] then return redis.call("DEL",KEYS[1]) end; return 0`;

const PendingOAuthStateSchema = z.object({
  v: z.literal(1),
  organizationId: z.string().min(1),
  serverId: z.string().min(1),
  serverUrlOrigin: z.string().min(1),
  userId: z.string().min(1),
  codeVerifier: z.string().min(1),
  redirectUri: z.string().min(1),
  clientId: z.string().min(1),
  browserNonce: z.string().min(1),
  discoveryState: z.custom<OAuthDiscoveryState>(
    (v) =>
      typeof v === "object" &&
      v !== null &&
      "authorizationServerMetadata" in v &&
      "resourceMetadata" in v,
  ),
});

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

type ResolvedOAuthAccessToken =
  | { status: "ready"; accessToken: string }
  | { status: "missing" };

export class GatewayMcpOAuthService {
  private readonly repo: GatewayMcpServerRepository;

  constructor(prisma: PrismaClient) {
    this.repo = new GatewayMcpServerRepository(prisma);
  }

  static getCallbackUrl(): string {
    return buildProductUrl(GATEWAY_MCP_OAUTH_CALLBACK_PATH);
  }

  static getFlowCookieName(state: string | null): string {
    const suffix = state?.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 12);
    return suffix
      ? `${GATEWAY_MCP_FLOW_COOKIE_NAME}_${suffix}`
      : GATEWAY_MCP_FLOW_COOKIE_NAME;
  }

  static serializeFlowCookieHeader(
    value: string,
    maxAgeSeconds: number,
    state: string | null = null,
  ): string {
    const callbackUrl = new URL(GatewayMcpOAuthService.getCallbackUrl());
    return [
      `${GatewayMcpOAuthService.getFlowCookieName(state)}=${value}`,
      "HttpOnly",
      "SameSite=Lax",
      `Path=${callbackUrl.pathname}`,
      `Max-Age=${maxAgeSeconds}`,
      ...(callbackUrl.protocol === "https:" ? ["Secure"] : []),
    ].join("; ");
  }

  static buildClientMetadataDocument() {
    return {
      client_id: getClientMetadataUrl(),
      ...buildBaseClientMetadata(GatewayMcpOAuthService.getCallbackUrl()),
      token_endpoint_auth_method: "none" as const,
    };
  }

  static toPublicOAuthConfig(
    stored: GatewayMcpStoredOAuthConfig | null,
  ): GatewayMcpPublicOAuthConfig | null {
    if (!stored) return null;
    return {
      registrationMode: stored.registrationMode,
      clientId: stored.clientId,
      hasClientSecret: stored.hasClientSecret,
      scopes: stored.scopes,
      tokenUrlOverride: stored.tokenUrlOverride,
    };
  }

  static encryptUserTokenPayload = encryptUserOAuthToken;
  static decryptUserTokenPayload = decryptUserOAuthToken;

  async discoverAuthorizationServer(
    serverUrl: string,
    options?: { requirePkce?: boolean; timeoutMs?: number },
  ) {
    const fetchFn = createOAuthFetch(
      options?.timeoutMs ?? DISCOVERY_TIMEOUT_MS,
    );
    const challenge = await probeMcpChallenge(
      serverUrl,
      fetchFn,
      new URL(serverUrl).origin,
    );
    const info = await discoverOAuthServerInfo(serverUrl, {
      resourceMetadataUrl: challenge.resourceMetadataUrl,
      fetchFn,
    }).catch(rethrowOAuthFlowError);
    const validated = await validateDiscovery(
      {
        authorizationServerUrl: String(info.authorizationServerUrl),
        resourceMetadata: info.resourceMetadata,
        authorizationServerMetadata: info.authorizationServerMetadata,
      },
      serverUrl,
      options,
    );
    return { issuer: validated.asMetadata.issuer, ...validated };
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
    if (server.authType !== "OAUTH_USER") {
      throw new InvalidRequestError("This MCP server does not use OAuth.");
    }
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
    const existingSecret = decryptOAuthClientSecret(server.encryptedCredential);
    if (existing.registrationMode === "static" && !existing.clientId) {
      throw new InvalidRequestError(
        "Configure a pre-registered OAuth Client ID in Settings before connecting.",
      );
    }

    const callbackUrl = GatewayMcpOAuthService.getCallbackUrl();
    const cimdUrl = getClientMetadataUrl();
    const fetchFn = createOAuthFetch(DISCOVERY_TIMEOUT_MS);
    const serverOrigin = new URL(server.url).origin;
    const challenge = await probeMcpChallenge(
      server.url,
      fetchFn,
      serverOrigin,
    );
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
            Promise.resolve(validateResourceUrl(server.url, resource)),
          saveDiscoveryState: async (next) => {
            validated = await validateDiscovery(next, server.url);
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
              ...buildClientInfo(existing.clientId, existingSecret),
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
          serverUrl: server.url,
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

    const nextOAuthConfig: GatewayMcpStoredOAuthConfig = {
      ...existing,
      clientId: activeClientId,
      hasClientSecret: Boolean(activeSecret),
      tokenEndpointAuthMethod: selectClientAuthMethod(
        buildClientInfo(activeClientId, activeSecret),
        validated.asMetadata.token_endpoint_auth_methods_supported ?? [],
      ),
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
      const saved = await this.repo.saveOAuthClientRegistration({
        organizationId: params.organizationId,
        serverId: server.id,
        expectedAuthType: "OAUTH_USER",
        expectedUpdatedAt: server.updatedAt,
        oauthConfig: nextOAuthConfig,
        ...(shouldWriteSecret
          ? {
              encryptedClientSecret: activeSecret
                ? encryptOAuthClientSecret(activeSecret)
                : null,
            }
          : {}),
        clearUserCredentials: isRebind,
      });
      if (!saved.updated) {
        throw new InvalidRequestError(
          "MCP server settings changed while starting OAuth. Try connecting again.",
        );
      }

      await invalidateGatewayMcpServerCache(params.organizationId, [
        server.name,
      ]);

      if (isRebind) {
        this.scheduleRemovedOAuthRevocation({
          oauthConfig: existing,
          encryptedCredential: server.encryptedCredential,
          userEncryptedCredentials: saved.removedUserCredentials,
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
    issParam: string | null;
    browserNonce: string | null;
    session: OrgAuthedContext["session"];
  }): Promise<{ redirectPath: string }> {
    if (!params.stateParam || !params.browserNonce || !defaultRedis) {
      throw new InvalidRequestError("Missing OAuth state or browser binding.");
    }

    const rawState = await defaultRedis.eval(
      CONSUME_STATE_LUA,
      1,
      `ai-gateway:mcp-oauth:state:${params.stateParam}`,
    );
    const parsedState =
      typeof rawState === "string"
        ? PendingOAuthStateSchema.safeParse(JSON.parse(rawState))
        : null;
    if (!parsedState?.success) {
      throw new InvalidRequestError(
        "OAuth authorization state is invalid or expired. Try connecting again.",
      );
    }
    const pending = parsedState.data;
    const expectedIssuer =
      pending.discoveryState.authorizationServerMetadata?.issuer ??
      pending.discoveryState.authorizationServerUrl;
    const issSupported =
      pending.discoveryState.authorizationServerMetadata
        ?.authorization_response_iss_parameter_supported === true;
    const resource = pending.discoveryState.resourceMetadata!.resource;

    if (!safeStringEqual(params.browserNonce, pending.browserNonce)) {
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

    // RFC 9207: validate `iss` before inspecting error params or redeeming code.
    try {
      validateAuthorizationResponseIssuer({
        iss: params.issParam ?? undefined,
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

    const ctx = await this.loadUserTokenContext({
      organizationId: pending.organizationId,
      serverId: pending.serverId,
      userId: pending.userId,
    });
    if (
      !ctx ||
      new URL(ctx.server.url).origin !== pending.serverUrlOrigin ||
      !matchesServerResource(resource, ctx.server.url) ||
      ctx.oauthConfig.clientId !== pending.clientId ||
      ctx.oauthConfig.issuer !== expectedIssuer
    ) {
      return redirect({ oauth_status: "error", oauth_error: "server_changed" });
    }

    let exchanged: OAuthTokens;
    try {
      exchanged = await exchangeAuthorization(expectedIssuer, {
        metadata: pending.discoveryState.authorizationServerMetadata,
        clientInformation: buildClientInfo(pending.clientId, ctx.clientSecret),
        authorizationCode: params.codeParam,
        iss: params.issParam ?? undefined,
        codeVerifier: pending.codeVerifier,
        redirectUri: pending.redirectUri,
        resource: new URL(resource),
        fetchFn: createOAuthFetch(TOKEN_TIMEOUT_MS),
      });
    } catch (error) {
      logger.warn("MCP OAuth token exchange failed", {
        organizationId: pending.organizationId,
        serverId: ctx.server.id,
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
    const saved = await this.repo.upsertUserCredentialIfServerMatches({
      organizationId: pending.organizationId,
      serverId: ctx.server.id,
      userId: pending.userId,
      expectedAuthType: "OAUTH_USER",
      expectedUpdatedAt: ctx.server.updatedAt,
      encryptedCredential: encryptUserOAuthToken(tokenPayload),
      expiresAt: tokenPayload.expiresAt
        ? new Date(tokenPayload.expiresAt)
        : null,
    });
    if (!saved) {
      revokeTokensBestEffort(ctx.oauthConfig, ctx.clientSecret, [
        tokenPayload,
      ]).catch(() => {});
      return redirect({
        oauth_status: "error",
        oauth_error: "server_changed",
      });
    }
    await invalidateUserOAuthCaches(
      pending.organizationId,
      ctx.server.id,
      ctx.server.updatedAt.getTime(),
      pending.userId,
    );
    await auditLog({
      session: { ...params.session, orgId: pending.organizationId },
      orgId: pending.organizationId,
      resourceType: "gatewayMcpUserCredential",
      resourceId: saved.id,
      action: "oauthConnect",
      after: {
        serverId: ctx.server.id,
        serverName: ctx.server.name,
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

  /**
   * Resolves a shared M2M OAuth 2.1 `client_credentials` Bearer header using
   * `@modelcontextprotocol/client`'s `ClientCredentialsProvider` + `fetchToken`,
   * with encrypted Redis caching keyed by `server.updatedAt` and a mutex to
   * prevent concurrent token minting.
   */
  async resolveClientCredentialsBearerHeader(params: {
    organizationId: string;
    server: {
      id: string;
      name: string;
      url: string;
      oauthConfig: GatewayMcpStoredOAuthConfig | null;
      encryptedCredential: string | null;
      updatedAt: number;
    };
    isResolvePath: boolean;
  }): Promise<{ name: string; value: string } | null> {
    const { organizationId, server, isResolvePath } = params;
    const cfg = server.oauthConfig;
    const clientSecret = decryptOAuthClientSecret(server.encryptedCredential);
    if (!cfg?.clientId || !clientSecret) return null;

    const cacheKey = `ai-gateway:mcp-oauth:m2m-token:${organizationId}:${server.id}:${server.updatedAt}`;
    const readCached =
      async (): Promise<GatewayMcpOAuthTokenPayload | null> => {
        if (!defaultRedis) return null;
        try {
          return decryptUserOAuthToken(await defaultRedis.get(cacheKey));
        } catch {
          return null;
        }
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

        const fetchFn = createOAuthFetch(timeoutMs);

        try {
          let issuer = cfg.tokenUrlOverride ?? cfg.issuer;
          let tokenEndpoint = cfg.tokenUrlOverride ?? cfg.tokenEndpoint;
          let resource =
            cfg.resource ?? resourceUrlFromServerUrl(server.url).toString();
          let authMethods: string[] = cfg.tokenEndpointAuthMethod
            ? [cfg.tokenEndpointAuthMethod]
            : ["client_secret_basic", "client_secret_post"];

          let activeCacheKey = cacheKey;
          if (!tokenEndpoint || !issuer) {
            const discovered = await this.discoverAuthorizationServer(
              server.url,
              { requirePkce: false, timeoutMs },
            );
            issuer = discovered.issuer;
            tokenEndpoint = discovered.asMetadata.token_endpoint;
            resource = discovered.resource;
            authMethods =
              discovered.asMetadata.token_endpoint_auth_methods_supported ??
              authMethods;
            const saved = await this.repo.saveOAuthClientRegistration({
              organizationId,
              serverId: server.id,
              expectedAuthType: "OAUTH_CLIENT_CREDENTIALS",
              expectedUpdatedAt: new Date(server.updatedAt),
              oauthConfig: {
                ...cfg,
                issuer,
                tokenEndpoint,
                revocationEndpoint: discovered.revocationEndpoint,
                resource,
                tokenEndpointAuthMethod: selectClientAuthMethod(
                  buildClientInfo(cfg.clientId!, clientSecret),
                  authMethods,
                ),
              },
            });
            if (!saved.updated) {
              const latestServer = await this.repo.findByIdWithCredentials({
                organizationId,
                id: server.id,
              });
              if (
                latestServer?.authType === "OAUTH_CLIENT_CREDENTIALS" &&
                latestServer.url === server.url &&
                defaultRedis
              ) {
                const latestKey = `ai-gateway:mcp-oauth:m2m-token:${organizationId}:${server.id}:${latestServer.updatedAt.getTime()}`;
                const latestToken = decryptUserOAuthToken(
                  await defaultRedis.get(latestKey).catch(() => null),
                );
                if (
                  latestToken &&
                  isUnexpired(latestToken) &&
                  matchesServerResource(latestToken.resource, server.url)
                ) {
                  return latestToken.accessToken;
                }
              }
              return null;
            }
            activeCacheKey = `ai-gateway:mcp-oauth:m2m-token:${organizationId}:${server.id}:${saved.updatedAt.getTime()}`;
            await invalidateGatewayMcpServerCache(organizationId, [
              server.name,
            ]);
          }

          const provider = new ClientCredentialsProvider({
            clientId: cfg.clientId!,
            clientSecret,
            scope: cfg.scopes ?? undefined,
            expectedIssuer: issuer,
          });
          const tokens = await fetchToken(provider, issuer, {
            metadata: buildTokenMetadata(issuer, tokenEndpoint, authMethods),
            resource: new URL(resource),
            scope: cfg.scopes ?? undefined,
            fetchFn,
          });
          const payload = toStoredTokenPayload(tokens, issuer, resource);
          if (defaultRedis) {
            const encryptedPayload = encryptUserOAuthToken(payload);
            const ttlSeconds = tokens.expires_in
              ? Math.max(5, Math.min(3600, Math.floor(tokens.expires_in)))
              : 300;
            await defaultRedis
              .set(activeCacheKey, encryptedPayload, "EX", ttlSeconds)
              .catch(() => {});
            if (activeCacheKey !== cacheKey) {
              await defaultRedis
                .set(cacheKey, encryptedPayload, "EX", Math.min(ttlSeconds, 30))
                .catch(() => {});
            }
          }
          return payload.accessToken;
        } catch (error) {
          logger.warn("Upstream MCP OAuth client_credentials grant failed", {
            organizationId,
            serverId: server.id,
            errorName: error instanceof Error ? error.name : "UnknownError",
          });
          return again && isUnexpired(again) ? again.accessToken : null;
        }
      },
      async () => {
        if (cached && isUnexpired(cached)) return cached.accessToken;
        const deadline = Date.now() + Math.min(timeoutMs, 2_500);
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 250));
          const latest = await readCached();
          if (latest && isUnexpired(latest)) return latest.accessToken;
        }
        return null;
      },
    );

    return minted ? { name: "Authorization", value: `Bearer ${minted}` } : null;
  }

  async resolveAccessToken(
    params: ResolveOAuthTokenParams,
  ): Promise<ResolvedOAuthAccessToken> {
    const current = decryptUserOAuthToken(params.userEncryptedCredential);
    const cfg = params.server.oauthConfig;
    if (
      !current ||
      !cfg?.issuer ||
      current.issuer !== cfg.issuer ||
      !matchesServerResource(current.resource, params.server.url)
    ) {
      return { status: "missing" };
    }
    if (!canRefreshToken(current, cfg)) return toTokenResult(current);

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
          !reloaded?.token ||
          !reloaded.oauthConfig.issuer ||
          reloaded.token.issuer !== reloaded.oauthConfig.issuer ||
          !matchesServerResource(reloaded.token.resource, reloaded.server.url)
        ) {
          return { status: "missing" };
        }
        return toTokenResult(reloaded.token);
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
      .map(decryptUserOAuthToken)
      .filter(
        (t): t is GatewayMcpOAuthTokenPayload =>
          t !== null &&
          (!oauthConfig.issuer || t.issuer === oauthConfig.issuer),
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
    const encryptedCredential = await this.repo.findUserEncryptedCredential({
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
    const issuer = latest?.oauthConfig.issuer ?? null;
    if (
      !latest?.token ||
      !issuer ||
      latest.token.issuer !== issuer ||
      !matchesServerResource(latest.token.resource, latest.server.url)
    ) {
      return { status: "missing" };
    }
    const { oauthConfig, token } = latest;
    if (
      !canRefreshToken(token, oauthConfig) ||
      !token.refreshToken ||
      !oauthConfig.tokenEndpoint ||
      !oauthConfig.clientId
    ) {
      return toTokenResult(token);
    }

    const resource =
      token.resource ??
      oauthConfig.resource ??
      resourceUrlFromServerUrl(latest.server.url).toString();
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
        resource: new URL(resource),
        fetchFn: createOAuthFetch(
          isResolvePath ? RESOLVE_REFRESH_TIMEOUT_MS : TOKEN_TIMEOUT_MS,
        ),
      });
      const nextToken = toStoredTokenPayload(
        refreshed,
        issuer,
        resource,
        token.refreshToken,
      );
      if (!latest.encryptedCredential) {
        return { status: "missing" };
      }
      const persisted = await this.repo.updateUserCredentialIfMatches({
        organizationId,
        serverId,
        userId,
        previousEncryptedCredential: latest.encryptedCredential,
        encryptedCredential: encryptUserOAuthToken(nextToken),
        expiresAt: nextToken.expiresAt ? new Date(nextToken.expiresAt) : null,
      });
      if (!persisted) {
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
          const deleted = await this.repo.deleteUserCredentialIfMatches({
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
            return toTokenResult(reloaded?.token ?? null);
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
  onAcquired: () => Promise<T>,
  onContended: () => Promise<T>,
): Promise<T> {
  const lockToken = randomBytes(16).toString("base64url");
  const acquired = defaultRedis
    ? await defaultRedis
        .set(lockKey, lockToken, "EX", OAUTH_REFRESH_LOCK_TTL_SECONDS, "NX")
        .then((res) => res === "OK")
        .catch(() => true)
    : true;
  if (!acquired) return onContended();
  try {
    return await onAcquired();
  } finally {
    if (defaultRedis) {
      await defaultRedis
        .eval(RELEASE_LOCK_LUA, 1, lockKey, lockToken)
        .catch(() => {});
    }
  }
}

async function invalidateUserOAuthCaches(
  organizationId: string,
  serverId: string,
  serverUpdatedAt: number,
  userId: string,
): Promise<void> {
  await Promise.all([
    invalidateGatewayMcpUserCredentialCache(
      organizationId,
      serverId,
      serverUpdatedAt,
      [userId],
    ),
    invalidateGatewayMcpToolsCache(organizationId, serverId, serverUpdatedAt, {
      userId,
    }),
  ]);
}

function buildTokenMetadata(
  issuer: string,
  tokenEndpoint: string,
  authMethods: string[],
  issSupported = false,
) {
  return {
    issuer,
    authorization_endpoint: tokenEndpoint,
    token_endpoint: tokenEndpoint,
    response_types_supported: ["code"],
    token_endpoint_auth_methods_supported: authMethods,
    authorization_response_iss_parameter_supported: issSupported,
  };
}

function buildProductUrl(path: string): string {
  const base = getProductBaseUrl();
  const basePath = base.pathname.replace(/\/$/, "");
  return `${base.origin}${basePath}${path}`;
}

function getClientMetadataUrl(): string {
  return buildProductUrl(GATEWAY_MCP_OAUTH_CLIENT_METADATA_PATH);
}

function matchesServerResource(
  tokenResource: string | undefined,
  serverUrl: string,
): boolean {
  if (!tokenResource) return true;
  try {
    return (
      new URL(tokenResource).origin === new URL(serverUrl).origin &&
      checkResourceAllowed({
        requestedResource: resourceUrlFromServerUrl(serverUrl),
        configuredResource: tokenResource,
      })
    );
  } catch {
    return false;
  }
}

function isUnexpired(token: GatewayMcpOAuthTokenPayload): boolean {
  return typeof token.expiresAt !== "number" || token.expiresAt > Date.now();
}

function isTokenFresh(token: GatewayMcpOAuthTokenPayload): boolean {
  if (!isUnexpired(token)) return false;
  if (typeof token.refreshAt === "number") {
    return token.refreshAt > Date.now();
  }
  return (
    typeof token.expiresAt !== "number" ||
    token.expiresAt > Date.now() + OAUTH_PROACTIVE_REFRESH_BUFFER_MS
  );
}

function canRefreshToken(
  token: GatewayMcpOAuthTokenPayload,
  cfg: GatewayMcpStoredOAuthConfig | null,
): boolean {
  return (
    !isTokenFresh(token) &&
    Boolean(token.refreshToken && cfg?.tokenEndpoint && cfg.clientId)
  );
}

function toTokenResult(
  token: GatewayMcpOAuthTokenPayload | null,
): ResolvedOAuthAccessToken {
  return token &&
    (typeof token.expiresAt !== "number" || token.expiresAt > Date.now())
    ? { status: "ready", accessToken: token.accessToken }
    : { status: "missing" };
}

function safeStringEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
