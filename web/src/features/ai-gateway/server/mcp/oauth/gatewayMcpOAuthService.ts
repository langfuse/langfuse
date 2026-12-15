import { randomBytes, timingSafeEqual } from "node:crypto";

import {
  type AuthorizationServerMetadata,
  checkResourceAllowed,
  discoverAuthorizationServerMetadata,
  discoverOAuthProtectedResourceMetadata,
  exchangeAuthorization,
  extractWWWAuthenticateParams,
  IssuerMismatchError,
  OAuthError,
  type OAuthTokens,
  refreshAuthorization,
  resourceUrlFromServerUrl,
  selectClientAuthMethod,
  startAuthorization as mcpStartAuthorization,
  validateAuthorizationResponseIssuer,
  validateClientMetadataUrl,
} from "@modelcontextprotocol/client";
import { InvalidRequestError, LangfuseNotFoundError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import {
  createSecureLlmFetch,
  logger,
  redis as defaultRedis,
  validateLlmConnectionBaseURL,
} from "@langfuse/shared/src/server";
import { z } from "zod/v4";

import { GATEWAY_MCP_PROTOCOL_VERSION } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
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
  type GatewayMcpOAuthTokenPayload,
  GatewayMcpOAuthRepository,
} from "./gatewayMcpOAuthRepository";

const OAUTH_STATE_TTL_SECONDS = 10 * 60;
const OAUTH_REFRESH_LOCK_TTL_SECONDS = 10;
const OAUTH_PROACTIVE_REFRESH_BUFFER_MS = 60_000;
const DISCOVERY_TIMEOUT_MS = 10_000;
const TOKEN_TIMEOUT_MS = 10_000;
const RESOLVE_REFRESH_TIMEOUT_MS = 3_500;
const REVOCATION_TIMEOUT_MS = 5_000;
const REVOCATION_CONCURRENCY = 10;
const OAUTH_CLIENT_NAME = "Langfuse AI Gateway";
const LOCALHOST_HOST_PATTERN = /^(localhost|127\.0\.0\.1|\[::1\])$/i;

export const GATEWAY_MCP_FLOW_COOKIE_NAME = "lf_gw_mcp_flow";

const CONSUME_STATE_LUA = `local v=redis.call("GET",KEYS[1]); if v then redis.call("DEL",KEYS[1]) end; return v`;
const RELEASE_LOCK_LUA = `if redis.call("GET",KEYS[1])==ARGV[1] then return redis.call("DEL",KEYS[1]) end; return 0`;
const PERMANENT_REFRESH_ERRORS = new Set([
  "invalid_grant",
  "invalid_client",
  "unauthorized_client",
]);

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

const DcrResponseSchema = z.object({
  client_id: z.string().min(1),
  client_secret: z.string().min(1).optional(),
});

type DiscoveredOAuthMetadata = {
  issuer: string;
  resource: string;
  asMetadata: AuthorizationServerMetadata;
  revocationEndpoint: string | null;
  challengeScope: string | null;
  prmScopesSupported: string[];
};

type ResolvedOAuthAccessToken =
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
      client_name: OAUTH_CLIENT_NAME,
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
    const fetchFn = createOAuthFetch(DISCOVERY_TIMEOUT_MS);
    const serverOrigin = new URL(serverUrl).origin;
    const challenge = await probeMcpServerChallenge(serverUrl, fetchFn);
    if (
      challenge.resourceMetadataUrl &&
      challenge.resourceMetadataUrl.origin !== serverOrigin
    ) {
      throw new InvalidRequestError(
        "MCP server returned a resource_metadata URL whose origin does not match the MCP server.",
      );
    }

    const prm = await discoverOAuthProtectedResourceMetadata(
      serverUrl,
      {
        protocolVersion: GATEWAY_MCP_PROTOCOL_VERSION,
        resourceMetadataUrl: challenge.resourceMetadataUrl,
      },
      fetchFn,
    ).catch(() => {
      throw new InvalidRequestError(
        "Could not discover OAuth Protected Resource Metadata (RFC 9728) for this MCP server.",
      );
    });

    if (new URL(prm.resource).origin !== serverOrigin) {
      throw new InvalidRequestError(
        "MCP Protected Resource Metadata resource origin does not match the MCP server.",
      );
    }
    if (
      !checkResourceAllowed({
        requestedResource: resourceUrlFromServerUrl(serverUrl),
        configuredResource: prm.resource,
      })
    ) {
      throw new InvalidRequestError(
        "MCP Protected Resource Metadata resource does not match the MCP server URL.",
      );
    }

    const issuer = prm.authorization_servers?.[0]?.trim();
    if (!issuer) {
      throw new InvalidRequestError(
        "MCP server Protected Resource Metadata did not advertise an authorization server.",
      );
    }
    await validateOAuthEndpointUrl(issuer, "authorization server issuer");

    const asMetadata = await discoverAuthorizationServerMetadata(issuer, {
      fetchFn,
      protocolVersion: GATEWAY_MCP_PROTOCOL_VERSION,
    }).catch((error: unknown) => {
      if (error instanceof IssuerMismatchError) {
        throw new InvalidRequestError(
          `Authorization server metadata issuer does not match expected issuer "${issuer}".`,
        );
      }
      throw new InvalidRequestError(
        "Could not discover OAuth Authorization Server Metadata (RFC 8414 / OIDC).",
      );
    });
    if (!asMetadata) {
      throw new InvalidRequestError(
        "Could not discover OAuth Authorization Server Metadata (RFC 8414 / OIDC).",
      );
    }
    if (!asMetadata.code_challenge_methods_supported?.includes("S256")) {
      throw new InvalidRequestError(
        "Upstream authorization server does not advertise PKCE S256 support.",
      );
    }

    const revocationEndpoint =
      "revocation_endpoint" in asMetadata &&
      typeof asMetadata.revocation_endpoint === "string"
        ? asMetadata.revocation_endpoint
        : null;
    for (const [label, url] of [
      ["authorization_endpoint", asMetadata.authorization_endpoint],
      ["token_endpoint", asMetadata.token_endpoint],
      ["registration_endpoint", asMetadata.registration_endpoint],
      ["revocation_endpoint", revocationEndpoint],
    ] as const) {
      if (url) await validateOAuthEndpointUrl(url, label);
    }

    return {
      issuer: asMetadata.issuer,
      resource: prm.resource,
      asMetadata,
      revocationEndpoint,
      challengeScope: challenge.scope ?? null,
      prmScopesSupported: prm.scopes_supported ?? [],
    };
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
    const discovery = await this.discoverAuthorizationServer(server.url);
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
    const { authorizationUrl, codeVerifier } = await mcpStartAuthorization(
      discovery.issuer,
      {
        metadata: discovery.asMetadata,
        clientInformation: { client_id: registration.clientId },
        redirectUrl: callbackUrl,
        scope: scope ?? undefined,
        state,
        resource: new URL(discovery.resource),
      },
    );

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

    return { authorizationUrl: authorizationUrl.toString(), browserNonce };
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
    try {
      validateAuthorizationResponseIssuer({
        iss: params.issParam ?? undefined,
        expectedIssuer: pending.expectedIssuer,
        issParameterSupported: pending.issSupported,
      });
    } catch {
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
      const tokens = await exchangeAuthorization(pending.expectedIssuer, {
        metadata: buildTokenMetadata({
          issuer: pending.expectedIssuer,
          tokenEndpoint: pending.tokenEndpoint,
          authMethod: pending.tokenEndpointAuthMethod,
          issSupported: pending.issSupported,
        }),
        clientInformation: buildClientInfo(pending.clientId, ctx.clientSecret),
        authorizationCode: params.codeParam,
        iss: params.issParam ?? undefined,
        codeVerifier: pending.codeVerifier,
        redirectUri: pending.redirectUri,
        resource: new URL(pending.resource),
        fetchFn: createOAuthFetch(TOKEN_TIMEOUT_MS),
      });
      tokenPayload = toStoredTokenPayload(
        tokens,
        pending.expectedIssuer,
        pending.resource,
      );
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
    const current = decryptUserOAuthToken(params.userEncryptedCredential);
    if (!current) return { status: "missing" };
    if (
      params.server.oauthConfig?.issuer &&
      current.issuer !== params.server.oauthConfig.issuer
    ) {
      return { status: "missing" };
    }

    const needsRefresh =
      typeof current.expiresAt === "number" &&
      current.expiresAt <= Date.now() + OAUTH_PROACTIVE_REFRESH_BUFFER_MS;
    if (!needsRefresh) {
      return { status: "ready", accessToken: current.accessToken };
    }
    if (
      !current.refreshToken ||
      !params.server.oauthConfig?.tokenEndpoint ||
      !params.server.oauthConfig?.clientId
    ) {
      return isUnexpired(current)
        ? { status: "ready", accessToken: current.accessToken }
        : { status: "missing" };
    }

    return this.refreshWithMutex(
      params.organizationId,
      params.server.id,
      params.userId,
      current,
      params.isResolvePath ? RESOLVE_REFRESH_TIMEOUT_MS : TOKEN_TIMEOUT_MS,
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
    const oauthConfig = removedOAuth.oauthConfig;
    const clientSecret = decryptOAuthClientSecret(
      removedOAuth.encryptedCredential,
    );
    const tokens = removedOAuth.userEncryptedCredentials
      .map(decryptUserOAuthToken)
      .filter(
        (t): t is GatewayMcpOAuthTokenPayload =>
          t !== null &&
          (!oauthConfig.issuer || t.issuer === oauthConfig.issuer),
      );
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
    const existing =
      params.server.oauthConfig ?? defaultStoredOAuthConfig("automatic");
    const existingSecret = decryptOAuthClientSecret(
      params.server.encryptedCredential,
    );
    const isIssuerChanged =
      Boolean(existing.issuer) && existing.issuer !== params.discovery.issuer;
    const { asMetadata } = params.discovery;
    const supportedAuth =
      asMetadata.token_endpoint_auth_methods_supported ?? [];

    let clientId: string;
    let authMethod: GatewayMcpOAuthTokenAuthMethod;
    let resolvedType: "static" | "cimd" | "dcr";
    let encryptedClientSecret: string | null | undefined;
    let hasClientSecret = existing.hasClientSecret;

    if (existing.registrationMode === "static") {
      if (!existing.clientId) {
        throw new InvalidRequestError(
          "Configure a pre-registered OAuth Client ID in Settings before connecting.",
        );
      }
      if (isIssuerChanged) {
        throw new InvalidRequestError(
          `MCP server now advertises authorization server "${params.discovery.issuer}", which does not match the issuer "${existing.issuer}" bound to the pre-registered client. Update the client credentials in Settings to rebind.`,
        );
      }
      clientId = existing.clientId;
      authMethod = selectClientAuthMethod(
        buildClientInfo(clientId, existingSecret),
        supportedAuth,
      );
      resolvedType = "static";
    } else if (
      existing.resolvedRegistrationType === "dcr" &&
      !isIssuerChanged &&
      existing.issuer === params.discovery.issuer &&
      existing.clientId
    ) {
      // Keep an existing working DCR binding on the same issuer.
      clientId = existing.clientId;
      authMethod =
        existing.tokenEndpointAuthMethod ??
        selectClientAuthMethod(
          buildClientInfo(clientId, existingSecret),
          supportedAuth,
        );
      resolvedType = "dcr";
    } else if (
      asMetadata.client_id_metadata_document_supported === true &&
      isValidPublicCimdUrl(
        GatewayMcpOAuthService.getClientMetadataDocumentUrl(),
      )
    ) {
      clientId = GatewayMcpOAuthService.getClientMetadataDocumentUrl();
      authMethod = "none";
      resolvedType = "cimd";
      hasClientSecret = false;
      if (
        isIssuerChanged ||
        (existing.clientId && existing.clientId !== clientId)
      ) {
        encryptedClientSecret = null;
      }
    } else {
      if (!asMetadata.registration_endpoint) {
        throw new InvalidRequestError(
          "This MCP server's authorization server does not support Client ID Metadata Documents or Dynamic Client Registration. Switch to Pre-registered client in Settings and enter a Client ID.",
        );
      }
      const dcr = await registerDynamicOAuthClient({
        registrationEndpoint: asMetadata.registration_endpoint,
        callbackUrl: params.callbackUrl,
        supportedAuthMethods: supportedAuth,
      });
      clientId = dcr.clientId;
      authMethod = selectClientAuthMethod(
        buildClientInfo(clientId, dcr.clientSecret),
        supportedAuth,
      );
      resolvedType = "dcr";
      hasClientSecret = Boolean(dcr.clientSecret);
      encryptedClientSecret = dcr.clientSecret
        ? encryptOAuthClientSecret(dcr.clientSecret)
        : null;
    }

    const rebind =
      existing.registrationMode === "automatic" &&
      (isIssuerChanged ||
        (Boolean(existing.clientId) && existing.clientId !== clientId));

    const { removedUserCredentials } = await this.repo.saveClientRegistration({
      organizationId: params.organizationId,
      serverId: params.server.id,
      oauthConfig: {
        ...existing,
        clientId,
        hasClientSecret,
        tokenEndpointAuthMethod: authMethod,
        resolvedRegistrationType: resolvedType,
        issuer: params.discovery.issuer,
        authorizationEndpoint: asMetadata.authorization_endpoint,
        tokenEndpoint: asMetadata.token_endpoint,
        revocationEndpoint: params.discovery.revocationEndpoint,
        resource: params.discovery.resource,
        authorizationResponseIssParameterSupported:
          asMetadata.authorization_response_iss_parameter_supported === true,
      },
      encryptedClientSecret,
      clearUserCredentials: rebind,
    });

    if (rebind) {
      await invalidateGatewayMcpServerCache(params.organizationId, [
        params.server.name,
      ]);
      this.scheduleRemovedOAuthRevocation({
        oauthConfig: existing,
        encryptedCredential: params.server.encryptedCredential,
        userEncryptedCredentials: removedUserCredentials,
      });
    }

    return {
      clientId,
      tokenEndpointAuthMethod: authMethod,
      configuredScopes: existing.scopes,
    };
  }

  private async refreshWithMutex(
    organizationId: string,
    serverId: string,
    userId: string,
    currentToken: GatewayMcpOAuthTokenPayload,
    timeoutMs: number,
  ): Promise<ResolvedOAuthAccessToken> {
    const fallback = (): ResolvedOAuthAccessToken =>
      isUnexpired(currentToken)
        ? { status: "ready", accessToken: currentToken.accessToken }
        : { status: "missing" };

    const lockKey = `ai-gateway:mcp-oauth:refresh-lock:${organizationId}:${serverId}:u:${userId}`;
    const lockToken = randomBytes(16).toString("base64url");
    const acquired = defaultRedis
      ? await defaultRedis
          .set(lockKey, lockToken, "EX", OAUTH_REFRESH_LOCK_TTL_SECONDS, "NX")
          .then((res) => res === "OK")
          .catch(() => true)
      : true;

    if (!acquired) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      const reloaded = await this.repo.loadUserTokenContext({
        organizationId,
        serverId,
        userId,
      });
      return reloaded?.token && isUnexpired(reloaded.token)
        ? { status: "ready", accessToken: reloaded.token.accessToken }
        : fallback();
    }

    try {
      const latest = await this.repo.loadUserTokenContext({
        organizationId,
        serverId,
        userId,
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

      const resource =
        latest.token.resource ??
        latest.oauthConfig.resource ??
        resourceUrlFromServerUrl(latest.server.url).toString();
      const updatedAt = latest.server.updatedAt.getTime();

      try {
        const refreshed = await refreshAuthorization(
          latest.oauthConfig.issuer,
          {
            metadata: buildTokenMetadata({
              issuer: latest.oauthConfig.issuer,
              tokenEndpoint: latest.oauthConfig.tokenEndpoint,
              authMethod: latest.oauthConfig.tokenEndpointAuthMethod ?? "none",
              issSupported:
                latest.oauthConfig.authorizationResponseIssParameterSupported,
            }),
            clientInformation: buildClientInfo(
              latest.oauthConfig.clientId,
              latest.clientSecret,
            ),
            refreshToken: latest.token.refreshToken,
            resource: new URL(resource),
            fetchFn: createOAuthFetch(timeoutMs),
          },
        );
        const nextToken = toStoredTokenPayload(
          refreshed,
          latest.oauthConfig.issuer,
          resource,
          latest.token.refreshToken,
        );
        await this.repo.saveUserToken({
          organizationId,
          serverId,
          userId,
          token: nextToken,
        });
        await invalidateGatewayMcpUserCredentialCache(
          organizationId,
          serverId,
          updatedAt,
          [userId],
        );
        return { status: "ready", accessToken: nextToken.accessToken };
      } catch (error) {
        if (
          error instanceof OAuthError &&
          PERMANENT_REFRESH_ERRORS.has(error.code)
        ) {
          logger.warn("Upstream MCP OAuth refresh permanently rejected", {
            organizationId,
            serverId,
            errorCode: error.code,
          });
          await this.repo.deleteUserToken({ organizationId, serverId, userId });
          await invalidateUserOAuthCaches(
            organizationId,
            serverId,
            updatedAt,
            userId,
          );
          return { status: "missing" };
        }
        logger.warn("Upstream MCP OAuth refresh failed transiently", {
          organizationId,
          serverId,
        });
        return isUnexpired(latest.token)
          ? { status: "ready", accessToken: latest.token.accessToken }
          : { status: "missing" };
      }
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

function createOAuthFetch(timeoutMs: number): typeof fetch {
  const secureFetch = createSecureLlmFetch({
    logContext: "ai-gateway-mcp-oauth",
  });
  return (input, init) => {
    let target: string | Request;
    if (typeof input === "string") target = input;
    else if (input instanceof URL) target = input.toString();
    else target = input;
    return secureFetch(target, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
    });
  };
}

async function probeMcpServerChallenge(
  serverUrl: string,
  fetchFn: typeof fetch,
): Promise<{ resourceMetadataUrl?: URL; scope?: string }> {
  try {
    const res = await fetchFn(serverUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": GATEWAY_MCP_PROTOCOL_VERSION,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "server/discover",
        params: {
          _meta: {
            "io.modelcontextprotocol/protocolVersion":
              GATEWAY_MCP_PROTOCOL_VERSION,
          },
        },
      }),
    });
    await res.body?.cancel().catch(() => {});
    if (res.status === 401) return extractWWWAuthenticateParams(res);
  } catch {
    // Fall back to RFC 9728 well-known discovery paths.
  }
  return {};
}

async function registerDynamicOAuthClient(params: {
  registrationEndpoint: string;
  callbackUrl: string;
  supportedAuthMethods: string[];
}): Promise<{ clientId: string; clientSecret: string | null }> {
  const isLoopback = LOCALHOST_HOST_PATTERN.test(
    new URL(params.callbackUrl).hostname,
  );
  const res = await createOAuthFetch(DISCOVERY_TIMEOUT_MS)(
    params.registrationEndpoint,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        client_name: OAUTH_CLIENT_NAME,
        redirect_uris: [params.callbackUrl],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        application_type: isLoopback ? "native" : "web",
        ...(params.supportedAuthMethods.includes("none")
          ? { token_endpoint_auth_method: "none" }
          : {}),
      }),
    },
  );
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new InvalidRequestError(
      `OAuth Dynamic Client Registration failed (HTTP ${res.status}).`,
    );
  }
  const parsed = DcrResponseSchema.safeParse(await res.json());
  if (!parsed.success) {
    throw new InvalidRequestError(
      "OAuth Dynamic Client Registration response is missing client_id.",
    );
  }
  return {
    clientId: parsed.data.client_id,
    clientSecret: parsed.data.client_secret ?? null,
  };
}

async function revokeTokensBestEffort(
  oauthConfig: GatewayMcpStoredOAuthConfig,
  clientSecret: string | null,
  tokens: readonly GatewayMcpOAuthTokenPayload[],
): Promise<void> {
  const { revocationEndpoint, clientId } = oauthConfig;
  if (!revocationEndpoint || !clientId || tokens.length === 0) return;

  const fetchFn = createOAuthFetch(REVOCATION_TIMEOUT_MS);
  const authMethod = oauthConfig.tokenEndpointAuthMethod ?? "none";

  for (let i = 0; i < tokens.length; i += REVOCATION_CONCURRENCY) {
    await Promise.all(
      tokens.slice(i, i + REVOCATION_CONCURRENCY).map(async (token) => {
        try {
          const body = new URLSearchParams({
            token: token.refreshToken ?? token.accessToken,
            token_type_hint: token.refreshToken
              ? "refresh_token"
              : "access_token",
          });
          const headers: Record<string, string> = {
            "content-type": "application/x-www-form-urlencoded",
            accept: "application/json",
          };
          if (authMethod === "client_secret_basic" && clientSecret) {
            const basic = Buffer.from(
              `${encodeURIComponent(clientId).replace(/%20/g, "+")}:${encodeURIComponent(clientSecret).replace(/%20/g, "+")}`,
              "utf8",
            ).toString("base64");
            headers.authorization = `Basic ${basic}`;
          } else {
            body.set("client_id", clientId);
            if (authMethod === "client_secret_post" && clientSecret) {
              body.set("client_secret", clientSecret);
            }
          }
          const res = await fetchFn(revocationEndpoint, {
            method: "POST",
            headers,
            body: body.toString(),
          });
          await res.body?.cancel().catch(() => {});
        } catch {
          // Best-effort RFC 7009 revocation.
        }
      }),
    );
  }
}

async function validateOAuthEndpointUrl(
  rawUrl: string,
  label: string,
): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new InvalidRequestError(
      `Discovered OAuth ${label} is not a valid URL.`,
    );
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new InvalidRequestError(
      `Discovered OAuth ${label} must not contain credentials or a fragment.`,
    );
  }
  try {
    await validateLlmConnectionBaseURL(rawUrl);
  } catch {
    throw new InvalidRequestError(
      `Discovered OAuth ${label} is blocked or invalid.`,
    );
  }
}

function buildTokenMetadata(params: {
  issuer: string;
  tokenEndpoint: string;
  authMethod: GatewayMcpOAuthTokenAuthMethod;
  issSupported: boolean;
}): AuthorizationServerMetadata {
  return {
    issuer: params.issuer,
    authorization_endpoint: params.tokenEndpoint,
    token_endpoint: params.tokenEndpoint,
    response_types_supported: ["code"],
    token_endpoint_auth_methods_supported: [params.authMethod],
    authorization_response_iss_parameter_supported: params.issSupported,
  };
}

function buildClientInfo(clientId: string, clientSecret: string | null) {
  return clientSecret
    ? { client_id: clientId, client_secret: clientSecret }
    : { client_id: clientId };
}

function toStoredTokenPayload(
  tokens: OAuthTokens,
  issuer: string,
  resource: string,
  fallbackRefreshToken?: string | null,
): GatewayMcpOAuthTokenPayload {
  return {
    v: 1,
    kind: "oauth_token",
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? fallbackRefreshToken ?? null,
    tokenType: tokens.token_type || "Bearer",
    expiresAt: tokens.expires_in
      ? Date.now() + Math.floor(tokens.expires_in * 1000)
      : null,
    scope: tokens.scope?.trim() || null,
    issuer,
    resource,
  };
}

function selectAuthorizationScope(params: {
  configuredScopes: string | null;
  challengeScope: string | null;
  prmScopesSupported: string[];
  asScopesSupported: string[];
}): string | null {
  const source =
    params.configuredScopes ??
    params.challengeScope ??
    (params.prmScopesSupported.length > 0
      ? params.prmScopesSupported.join(" ")
      : null);
  const tokens = source
    ? [...new Set(source.split(/\s+/).filter(Boolean))]
    : [];
  if (
    params.asScopesSupported.includes("offline_access") &&
    !tokens.includes("offline_access")
  ) {
    tokens.push("offline_access");
  }
  return tokens.length > 0 ? tokens.join(" ") : null;
}

function isValidPublicCimdUrl(rawUrl: string): boolean {
  try {
    validateClientMetadataUrl(rawUrl);
    return !LOCALHOST_HOST_PATTERN.test(new URL(rawUrl).hostname);
  } catch {
    return false;
  }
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
