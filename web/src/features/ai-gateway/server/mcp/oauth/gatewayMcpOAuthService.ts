import { randomBytes, timingSafeEqual } from "node:crypto";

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
import type {
  GatewayMcpServerWithCredentialsRecord,
  RemovedOAuthCredentialsSnapshot,
} from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerRepository";
import { invalidateGatewayMcpToolsCache } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpToolCatalogService";
import {
  invalidateGatewayMcpServerCache,
  invalidateGatewayMcpUserCredentialCache,
} from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type {
  GatewayMcpOAuthTokenAuthMethod,
  GatewayMcpPublicOAuthConfig,
  GatewayMcpStoredOAuthConfig,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import { getProductBaseUrl } from "@/src/utils/base-url";
import {
  decryptOAuthClientSecret,
  decryptUserOAuthToken,
  defaultStoredOAuthConfig,
  encryptOAuthClientSecret,
  encryptUserOAuthToken,
  GatewayMcpOAuthRepository,
} from "./gatewayMcpOAuthRepository";
import {
  createOAuthAuthorizationRequest,
  defaultCanonicalResource,
  type DiscoveredOAuthMetadata,
  discoverOAuthServer,
  exchangeOAuthCode,
  type GatewayMcpOAuthTokenPayload,
  isCallbackIssuerValid,
  isValidPublicCimdUrl,
  refreshOAuthToken,
  registerDynamicOAuthClient,
  revokeTokensBestEffort,
  selectAuthorizationScope,
  selectTokenAuthMethod,
} from "./oauthClient";

const OAUTH_STATE_TTL_SECONDS = 10 * 60;
const OAUTH_REFRESH_LOCK_TTL_SECONDS = 10;
const OAUTH_PROACTIVE_REFRESH_BUFFER_MS = 60_000;
const RESOLVE_REFRESH_TIMEOUT_MS = 3_500;
const TOKEN_REFRESH_TIMEOUT_MS = 10_000;

export const GATEWAY_MCP_FLOW_COOKIE_NAME = "lf_gw_mcp_flow";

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
  resource: z.string().min(1),
  expectedIssuer: z.string().min(1),
  issSupported: z.boolean(),
  tokenEndpoint: z.string().min(1),
  clientId: z.string().min(1),
  tokenEndpointAuthMethod: z.enum([
    "none",
    "client_secret_basic",
    "client_secret_post",
  ]),
  browserNonce: z.string().min(1),
});

export type ResolvedOAuthAccessToken =
  | { status: "ready"; accessToken: string }
  | { status: "missing" };

export class GatewayMcpOAuthService {
  private readonly repo: GatewayMcpOAuthRepository;

  constructor(prisma: PrismaClient) {
    this.repo = new GatewayMcpOAuthRepository(prisma);
  }

  static getCallbackUrl(): string {
    return new URL(
      GATEWAY_MCP_OAUTH_CALLBACK_PATH,
      getProductBaseUrl(),
    ).toString();
  }

  static serializeFlowCookieHeader(
    value: string,
    maxAgeSeconds: number,
  ): string {
    const callbackUrl = new URL(GatewayMcpOAuthService.getCallbackUrl());
    return [
      `${GATEWAY_MCP_FLOW_COOKIE_NAME}=${value}`,
      "HttpOnly",
      "SameSite=Lax",
      `Path=${callbackUrl.pathname}`,
      `Max-Age=${maxAgeSeconds}`,
      ...(callbackUrl.protocol === "https:" ? ["Secure"] : []),
    ].join("; ");
  }

  static getClientMetadataDocumentUrl(): string {
    return new URL(
      GATEWAY_MCP_OAUTH_CLIENT_METADATA_PATH,
      getProductBaseUrl(),
    ).toString();
  }

  static buildClientMetadataDocument() {
    return {
      client_id: GatewayMcpOAuthService.getClientMetadataDocumentUrl(),
      client_name: "Langfuse AI Gateway",
      client_uri: getProductBaseUrl().toString().replace(/\/$/, ""),
      redirect_uris: [GatewayMcpOAuthService.getCallbackUrl()],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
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
    };
  }

  static encryptUserTokenPayload(payload: GatewayMcpOAuthTokenPayload): string {
    return encryptUserOAuthToken(payload);
  }

  static decryptUserTokenPayload(
    encrypted: string | null,
  ): GatewayMcpOAuthTokenPayload | null {
    return decryptUserOAuthToken(encrypted);
  }

  async discoverAuthorizationServer(
    serverUrl: string,
  ): Promise<DiscoveredOAuthMetadata> {
    return discoverOAuthServer(serverUrl);
  }

  async startAuthorization(params: {
    organizationId: string;
    serverId: string;
    session: OrgAuthedContext["session"];
  }): Promise<{ authorizationUrl: string; browserNonce: string }> {
    const server = await this.repo.findServerWithCredentials({
      organizationId: params.organizationId,
      serverId: params.serverId,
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

    const callbackUrl = GatewayMcpOAuthService.getCallbackUrl();
    const discovery = await discoverOAuthServer(server.url);
    const registration = await this.resolveClientRegistration({
      organizationId: params.organizationId,
      server,
      discovery,
      callbackUrl,
    });

    const scope = selectAuthorizationScope({
      configuredScopes: registration.configuredScopes,
      challengeScope: discovery.challengeScope,
      prmScopesSupported: discovery.prmScopesSupported,
      asScopesSupported: discovery.asMetadata.scopes_supported ?? [],
    });

    const state = randomBytes(32).toString("base64url");
    const browserNonce = randomBytes(32).toString("base64url");
    const { authorizationUrl, codeVerifier } =
      await createOAuthAuthorizationRequest({
        discovery,
        clientId: registration.clientId,
        redirectUri: callbackUrl,
        scope,
        state,
      });

    await defaultRedis.set(
      `ai-gateway:mcp-oauth:state:${state}`,
      JSON.stringify(
        PendingOAuthStateSchema.parse({
          v: 1,
          organizationId: params.organizationId,
          serverId: server.id,
          serverUrlOrigin: new URL(server.url).origin,
          userId: params.session.user.id,
          codeVerifier,
          redirectUri: callbackUrl,
          resource: discovery.resource,
          expectedIssuer: discovery.issuer,
          issSupported:
            discovery.asMetadata
              .authorization_response_iss_parameter_supported === true,
          tokenEndpoint: discovery.asMetadata.token_endpoint,
          clientId: registration.clientId,
          tokenEndpointAuthMethod: registration.tokenEndpointAuthMethod,
          browserNonce,
        }),
      ),
      "EX",
      OAUTH_STATE_TTL_SECONDS,
    );

    return { authorizationUrl, browserNonce };
  }

  async completeCallback(params: {
    stateParam: string | null;
    codeParam: string | null;
    errorParam: string | null;
    issParam: string | null;
    browserNonce: string | null;
    session: OrgAuthedContext["session"];
  }): Promise<{ redirectPath: string }> {
    if (!params.stateParam || !params.browserNonce) {
      throw new InvalidRequestError("Missing OAuth state or browser binding.");
    }
    if (!defaultRedis) {
      throw new InvalidRequestError(
        "Redis is required to complete OAuth authorization flows.",
      );
    }

    const rawState = await defaultRedis.eval(
      CONSUME_STATE_LUA,
      1,
      `ai-gateway:mcp-oauth:state:${params.stateParam}`,
    );
    if (typeof rawState !== "string") {
      throw new InvalidRequestError(
        "OAuth authorization state is invalid or expired. Try connecting again.",
      );
    }

    const parsedState = PendingOAuthStateSchema.safeParse(JSON.parse(rawState));
    if (!parsedState.success) {
      throw new InvalidRequestError("Invalid OAuth authorization state.");
    }
    const pending = parsedState.data;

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
    const errorRedirect = (oauthError: string) => ({
      redirectPath: appendQueryParams(baseRedirectPath, {
        oauth_status: "error",
        oauth_error: oauthError,
      }),
    });

    // RFC 9207: validate `iss` BEFORE inspecting error parameters or redeeming code.
    if (
      !isCallbackIssuerValid({
        iss: params.issParam,
        expectedIssuer: pending.expectedIssuer,
        issSupported: pending.issSupported,
      })
    ) {
      return errorRedirect("issuer_mismatch");
    }
    if (params.errorParam) {
      return errorRedirect(sanitizeOAuthErrorCode(params.errorParam));
    }
    if (!params.codeParam) return errorRedirect("missing_code");

    const ctx = await this.repo.loadUserTokenContext({
      organizationId: pending.organizationId,
      serverId: pending.serverId,
      userId: pending.userId,
    });
    if (
      !ctx ||
      new URL(ctx.server.url).origin !== pending.serverUrlOrigin ||
      ctx.oauthConfig.clientId !== pending.clientId ||
      ctx.oauthConfig.issuer !== pending.expectedIssuer
    ) {
      return errorRedirect("server_changed");
    }

    let tokenPayload: GatewayMcpOAuthTokenPayload;
    try {
      tokenPayload = await exchangeOAuthCode({
        issuer: pending.expectedIssuer,
        tokenEndpoint: pending.tokenEndpoint,
        authMethod: pending.tokenEndpointAuthMethod,
        issSupported: pending.issSupported,
        clientId: pending.clientId,
        clientSecret: ctx.clientSecret,
        code: params.codeParam,
        iss: params.issParam,
        codeVerifier: pending.codeVerifier,
        redirectUri: pending.redirectUri,
        resource: pending.resource,
      });
    } catch (error) {
      logger.warn("MCP OAuth token exchange failed", {
        organizationId: pending.organizationId,
        serverId: ctx.server.id,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return errorRedirect("token_exchange_failed");
    }

    const saved = await this.repo.saveUserToken({
      organizationId: pending.organizationId,
      serverId: ctx.server.id,
      userId: pending.userId,
      token: tokenPayload,
    });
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
        issuer: pending.expectedIssuer,
      },
    });

    return {
      redirectPath: appendQueryParams(baseRedirectPath, {
        oauth_status: "connected",
      }),
    };
  }

  async resolveBearerHeader(params: {
    organizationId: string;
    server: {
      id: string;
      url: string;
      oauthConfig: GatewayMcpStoredOAuthConfig | null;
    };
    userId: string;
    userEncryptedCredential: string | null;
    isResolvePath: boolean;
  }): Promise<{ name: string; value: string } | null> {
    const token = await this.resolveAccessToken(params);
    return token.status === "ready"
      ? { name: "Authorization", value: `Bearer ${token.accessToken}` }
      : null;
  }

  async resolveAccessToken(params: {
    organizationId: string;
    server: {
      id: string;
      url: string;
      oauthConfig: GatewayMcpStoredOAuthConfig | null;
    };
    userId: string;
    userEncryptedCredential: string | null;
    isResolvePath: boolean;
  }): Promise<ResolvedOAuthAccessToken> {
    const currentToken = decryptUserOAuthToken(params.userEncryptedCredential);
    if (!currentToken) return { status: "missing" };
    if (
      params.server.oauthConfig?.issuer &&
      currentToken.issuer !== params.server.oauthConfig.issuer
    ) {
      return { status: "missing" };
    }

    const needsRefresh =
      typeof currentToken.expiresAt === "number" &&
      currentToken.expiresAt <= Date.now() + OAUTH_PROACTIVE_REFRESH_BUFFER_MS;
    if (!needsRefresh) {
      return { status: "ready", accessToken: currentToken.accessToken };
    }
    if (
      !currentToken.refreshToken ||
      !params.server.oauthConfig?.tokenEndpoint ||
      !params.server.oauthConfig?.clientId
    ) {
      return isUnexpired(currentToken)
        ? { status: "ready", accessToken: currentToken.accessToken }
        : { status: "missing" };
    }

    return this.refreshWithMutex({
      organizationId: params.organizationId,
      serverId: params.server.id,
      userId: params.userId,
      currentToken,
      timeoutMs: params.isResolvePath
        ? RESOLVE_REFRESH_TIMEOUT_MS
        : TOKEN_REFRESH_TIMEOUT_MS,
    });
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
    const oauthConfig = removedOAuth.oauthConfig;
    const clientSecret = decryptOAuthClientSecret(
      removedOAuth.encryptedCredential,
    );
    const tokens: GatewayMcpOAuthTokenPayload[] = [];
    for (const encrypted of removedOAuth.userEncryptedCredentials) {
      const token = decryptUserOAuthToken(encrypted);
      if (
        token &&
        (!oauthConfig.issuer || token.issuer === oauthConfig.issuer)
      ) {
        tokens.push(token);
      }
    }
    if (tokens.length === 0) return;

    revokeTokensBestEffort(oauthConfig, clientSecret, tokens).catch((error) => {
      logger.warn("Background MCP OAuth token revocation failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  private async resolveClientRegistration(params: {
    organizationId: string;
    server: GatewayMcpServerWithCredentialsRecord;
    discovery: DiscoveredOAuthMetadata;
    callbackUrl: string;
  }): Promise<{
    clientId: string;
    tokenEndpointAuthMethod: GatewayMcpOAuthTokenAuthMethod;
    configuredScopes: string | null;
  }> {
    const existingConfig =
      params.server.oauthConfig ?? defaultStoredOAuthConfig("automatic");
    const existingClientSecret = decryptOAuthClientSecret(
      params.server.encryptedCredential,
    );
    const isIssuerChanged =
      Boolean(existingConfig.issuer) &&
      existingConfig.issuer !== params.discovery.issuer;
    const { asMetadata } = params.discovery;
    const supportedAuth =
      asMetadata.token_endpoint_auth_methods_supported ?? [];

    const saveRegistration = async (options: {
      patch: Partial<GatewayMcpStoredOAuthConfig>;
      encryptedClientSecret?: string | null;
      rebind?: boolean;
    }) => {
      const { removedUserCredentials } = await this.repo.saveClientRegistration(
        {
          organizationId: params.organizationId,
          serverId: params.server.id,
          oauthConfig: {
            ...existingConfig,
            issuer: params.discovery.issuer,
            authorizationEndpoint: asMetadata.authorization_endpoint,
            tokenEndpoint: asMetadata.token_endpoint,
            revocationEndpoint: params.discovery.revocationEndpoint,
            resource: params.discovery.resource,
            authorizationResponseIssParameterSupported:
              asMetadata.authorization_response_iss_parameter_supported ===
              true,
            ...options.patch,
          },
          encryptedClientSecret: options.encryptedClientSecret,
          clearUserCredentials: options.rebind,
        },
      );

      if (options.rebind) {
        await invalidateGatewayMcpServerCache(params.organizationId, [
          params.server.name,
        ]);
        this.scheduleRemovedOAuthRevocation({
          oauthConfig: existingConfig,
          encryptedCredential: params.server.encryptedCredential,
          userEncryptedCredentials: removedUserCredentials,
        });
      }
    };

    if (existingConfig.registrationMode === "static") {
      if (!existingConfig.clientId) {
        throw new InvalidRequestError(
          "Configure a pre-registered OAuth Client ID in Settings before connecting.",
        );
      }
      if (isIssuerChanged) {
        throw new InvalidRequestError(
          `MCP server now advertises authorization server "${params.discovery.issuer}", which does not match the issuer "${existingConfig.issuer}" bound to the pre-registered client. Update the client credentials in Settings to rebind.`,
        );
      }
      const authMethod = selectTokenAuthMethod(
        existingConfig.clientId,
        existingClientSecret,
        supportedAuth,
      );
      await saveRegistration({
        patch: {
          tokenEndpointAuthMethod: authMethod,
          resolvedRegistrationType: "static",
        },
      });
      return {
        clientId: existingConfig.clientId,
        tokenEndpointAuthMethod: authMethod,
        configuredScopes: existingConfig.scopes,
      };
    }

    // 1. Preserve an existing working DCR client on the same issuer.
    if (
      existingConfig.resolvedRegistrationType === "dcr" &&
      !isIssuerChanged &&
      existingConfig.issuer === params.discovery.issuer &&
      existingConfig.clientId
    ) {
      const authMethod =
        existingConfig.tokenEndpointAuthMethod ??
        selectTokenAuthMethod(
          existingConfig.clientId,
          existingClientSecret,
          supportedAuth,
        );
      await saveRegistration({ patch: {} });
      return {
        clientId: existingConfig.clientId,
        tokenEndpointAuthMethod: authMethod,
        configuredScopes: existingConfig.scopes,
      };
    }

    // 2. CIMD when AS supports it and Langfuse has a public HTTPS URL.
    const cimdUrl = GatewayMcpOAuthService.getClientMetadataDocumentUrl();
    if (
      asMetadata.client_id_metadata_document_supported === true &&
      isValidPublicCimdUrl(cimdUrl)
    ) {
      const rebind =
        isIssuerChanged ||
        (Boolean(existingConfig.clientId) &&
          existingConfig.clientId !== cimdUrl);
      await saveRegistration({
        rebind,
        ...(rebind ? { encryptedClientSecret: null } : {}),
        patch: {
          clientId: cimdUrl,
          hasClientSecret: false,
          tokenEndpointAuthMethod: "none",
          resolvedRegistrationType: "cimd",
        },
      });
      return {
        clientId: cimdUrl,
        tokenEndpointAuthMethod: "none",
        configuredScopes: existingConfig.scopes,
      };
    }

    // 3. Fallback to RFC 7591 Dynamic Client Registration.
    if (!asMetadata.registration_endpoint) {
      throw new InvalidRequestError(
        "This MCP server's authorization server does not support Client ID Metadata Documents or Dynamic Client Registration. Switch to Pre-registered client in Settings and enter a Client ID.",
      );
    }

    const registered = await registerDynamicOAuthClient({
      registrationEndpoint: asMetadata.registration_endpoint,
      callbackUrl: params.callbackUrl,
      supportedAuthMethods: supportedAuth,
    });
    const dcrAuthMethod = selectTokenAuthMethod(
      registered.clientId,
      registered.clientSecret,
      supportedAuth,
    );
    const rebind =
      isIssuerChanged ||
      (Boolean(existingConfig.clientId) &&
        existingConfig.clientId !== registered.clientId);

    await saveRegistration({
      rebind,
      encryptedClientSecret: registered.clientSecret
        ? encryptOAuthClientSecret(registered.clientSecret)
        : null,
      patch: {
        clientId: registered.clientId,
        hasClientSecret: Boolean(registered.clientSecret),
        tokenEndpointAuthMethod: dcrAuthMethod,
        resolvedRegistrationType: "dcr",
      },
    });
    return {
      clientId: registered.clientId,
      tokenEndpointAuthMethod: dcrAuthMethod,
      configuredScopes: existingConfig.scopes,
    };
  }

  private async refreshWithMutex(params: {
    organizationId: string;
    serverId: string;
    userId: string;
    currentToken: GatewayMcpOAuthTokenPayload;
    timeoutMs: number;
  }): Promise<ResolvedOAuthAccessToken> {
    const lockKey = `ai-gateway:mcp-oauth:refresh-lock:${params.organizationId}:${params.serverId}:u:${params.userId}`;
    const lockToken = randomBytes(16).toString("base64url");
    let acquired = true;

    if (defaultRedis) {
      acquired = await defaultRedis
        .set(lockKey, lockToken, "EX", OAUTH_REFRESH_LOCK_TTL_SECONDS, "NX")
        .then((res) => res === "OK")
        .catch(() => true);
    }

    if (!acquired) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      const reloaded = await this.repo.loadUserTokenContext({
        organizationId: params.organizationId,
        serverId: params.serverId,
        userId: params.userId,
      });
      if (reloaded?.token && isUnexpired(reloaded.token)) {
        return { status: "ready", accessToken: reloaded.token.accessToken };
      }
      return isUnexpired(params.currentToken)
        ? { status: "ready", accessToken: params.currentToken.accessToken }
        : { status: "missing" };
    }

    try {
      const latest = await this.repo.loadUserTokenContext({
        organizationId: params.organizationId,
        serverId: params.serverId,
        userId: params.userId,
      });
      if (
        !latest?.token ||
        !latest.oauthConfig.issuer ||
        latest.token.issuer !== latest.oauthConfig.issuer ||
        !latest.oauthConfig.tokenEndpoint ||
        !latest.oauthConfig.clientId
      ) {
        return { status: "missing" };
      }
      if (
        typeof latest.token.expiresAt !== "number" ||
        latest.token.expiresAt > Date.now() + OAUTH_PROACTIVE_REFRESH_BUFFER_MS
      ) {
        return { status: "ready", accessToken: latest.token.accessToken };
      }
      if (!latest.token.refreshToken) {
        return isUnexpired(latest.token)
          ? { status: "ready", accessToken: latest.token.accessToken }
          : { status: "missing" };
      }

      const result = await refreshOAuthToken({
        issuer: latest.oauthConfig.issuer,
        tokenEndpoint: latest.oauthConfig.tokenEndpoint,
        authMethod: latest.oauthConfig.tokenEndpointAuthMethod ?? "none",
        issSupported:
          latest.oauthConfig.authorizationResponseIssParameterSupported,
        clientId: latest.oauthConfig.clientId,
        clientSecret: latest.clientSecret,
        refreshToken: latest.token.refreshToken,
        resource:
          latest.token.resource ??
          latest.oauthConfig.resource ??
          defaultCanonicalResource(latest.server.url),
        timeoutMs: params.timeoutMs,
      });

      const updatedAt = latest.server.updatedAt.getTime();
      if (result.ok) {
        await this.repo.saveUserToken({
          organizationId: params.organizationId,
          serverId: params.serverId,
          userId: params.userId,
          token: result.token,
        });
        await invalidateGatewayMcpUserCredentialCache(
          params.organizationId,
          params.serverId,
          updatedAt,
          [params.userId],
        );
        return { status: "ready", accessToken: result.token.accessToken };
      }

      if (result.permanent) {
        logger.warn("Upstream MCP OAuth refresh permanently rejected", {
          organizationId: params.organizationId,
          serverId: params.serverId,
          errorCode: result.errorCode,
        });
        await this.repo.deleteUserToken({
          organizationId: params.organizationId,
          serverId: params.serverId,
          userId: params.userId,
        });
        await invalidateUserOAuthCaches(
          params.organizationId,
          params.serverId,
          updatedAt,
          params.userId,
        );
        return { status: "missing" };
      }

      logger.warn("Upstream MCP OAuth refresh failed transiently", {
        organizationId: params.organizationId,
        serverId: params.serverId,
      });
      return isUnexpired(latest.token)
        ? { status: "ready", accessToken: latest.token.accessToken }
        : { status: "missing" };
    } finally {
      if (defaultRedis) {
        await defaultRedis
          .eval(RELEASE_LOCK_LUA, 1, lockKey, lockToken)
          .catch(() => {});
      }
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

function safeStringEqual(left: string, right: string): boolean {
  const leftBuf = Buffer.from(left, "utf8");
  const rightBuf = Buffer.from(right, "utf8");
  return (
    leftBuf.length === rightBuf.length && timingSafeEqual(leftBuf, rightBuf)
  );
}

function sanitizeOAuthErrorCode(rawCode: string): string {
  return (
    rawCode
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 64) || "oauth_failed"
  );
}

function appendQueryParams(
  path: string,
  params: Record<string, string>,
): string {
  const url = new URL(path, "http://langfuse.invalid");
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return `${url.pathname}${url.search}`;
}

function isUnexpired(token: GatewayMcpOAuthTokenPayload): boolean {
  return typeof token.expiresAt !== "number" || token.expiresAt > Date.now();
}
