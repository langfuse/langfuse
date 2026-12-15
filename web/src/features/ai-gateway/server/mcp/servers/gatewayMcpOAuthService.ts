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
import { decrypt, encrypt } from "@langfuse/shared/encryption";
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
import {
  requireGatewayMcpAdmin,
  requireGatewayMcpInvoke,
} from "@/src/features/ai-gateway/server/gatewayAccess";
import {
  invalidateGatewayMcpServerCache,
  invalidateGatewayMcpUserCredentialCache,
} from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import {
  type GatewayMcpOAuthTokenAuthMethod,
  type GatewayMcpPublicOAuthConfig,
  type GatewayMcpStoredOAuthConfig,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import { getProductBaseUrl } from "@/src/utils/base-url";
import {
  GatewayMcpServerRepository,
  type GatewayMcpServerWithCredentialsRecord,
  type RemovedOAuthCredentialsSnapshot,
} from "./gatewayMcpServerRepository";
import { invalidateGatewayMcpToolsCache } from "./gatewayMcpToolCatalogService";

const OAUTH_STATE_TTL_SECONDS = 10 * 60;
const OAUTH_LOCK_TTL_SECONDS = 10;
const OAUTH_REFRESH_BACKOFF_TTL_SECONDS = 15;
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

const GatewayMcpOAuthTokenPayloadSchema = z.object({
  v: z.literal(1),
  kind: z.literal("oauth_token"),
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).nullable(),
  tokenType: z.string().min(1),
  expiresAt: z.number().int().positive().nullable(),
  scope: z.string().nullable(),
  issuer: z.string().min(1),
  resource: z.string().min(1).optional(),
});

export type GatewayMcpOAuthTokenPayload = z.infer<
  typeof GatewayMcpOAuthTokenPayloadSchema
>;

const GatewayMcpOAuthServerSecretPayloadSchema = z.object({
  v: z.literal(1),
  kind: z.literal("oauth_server"),
  clientSecret: z.string().min(1).nullable(),
  token: GatewayMcpOAuthTokenPayloadSchema.nullable(),
});

export type GatewayMcpOAuthServerSecretPayload = z.infer<
  typeof GatewayMcpOAuthServerSecretPayloadSchema
>;

const PendingOAuthStateSchema = z.object({
  v: z.literal(1),
  organizationId: z.string().min(1),
  serverId: z.string().min(1),
  serverUrlOrigin: z.string().min(1),
  userId: z.string().min(1),
  authType: z.enum(["OAUTH_SHARED", "OAUTH_USER"]),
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

export type ResolvedOAuthAccessToken =
  | { status: "ready"; accessToken: string }
  | { status: "missing" };

export class GatewayMcpOAuthService {
  private readonly repo: GatewayMcpServerRepository;

  constructor(prisma: PrismaClient) {
    this.repo = new GatewayMcpServerRepository(prisma);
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
      connectedAt: stored.connectedAt,
      tokenExpiresAt: stored.tokenExpiresAt,
      grantedScopes: stored.grantedScopes,
    };
  }

  static encryptServerSecretPayload(
    payload: GatewayMcpOAuthServerSecretPayload,
  ): string {
    return encrypt(JSON.stringify(payload));
  }

  static decryptServerSecretPayload(
    encrypted: string | null,
  ): GatewayMcpOAuthServerSecretPayload | null {
    return decryptJsonSchema(
      encrypted,
      GatewayMcpOAuthServerSecretPayloadSchema,
    );
  }

  static encryptUserTokenPayload(payload: GatewayMcpOAuthTokenPayload): string {
    return encrypt(JSON.stringify(payload));
  }

  static decryptUserTokenPayload(
    encrypted: string | null,
  ): GatewayMcpOAuthTokenPayload | null {
    return decryptJsonSchema(encrypted, GatewayMcpOAuthTokenPayloadSchema);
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

    let prm;
    try {
      prm = await discoverOAuthProtectedResourceMetadata(
        serverUrl,
        {
          protocolVersion: GATEWAY_MCP_PROTOCOL_VERSION,
          resourceMetadataUrl: challenge.resourceMetadataUrl,
        },
        fetchFn,
      );
    } catch {
      throw new InvalidRequestError(
        "Could not discover OAuth Protected Resource Metadata (RFC 9728) for this MCP server.",
      );
    }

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

    let asMetadata: AuthorizationServerMetadata | undefined;
    try {
      asMetadata = await discoverAuthorizationServerMetadata(issuer, {
        fetchFn,
        protocolVersion: GATEWAY_MCP_PROTOCOL_VERSION,
      });
    } catch (error) {
      if (error instanceof IssuerMismatchError) {
        throw new InvalidRequestError(
          `Authorization server metadata issuer does not match expected issuer "${issuer}".`,
        );
      }
      throw new InvalidRequestError(
        "Could not discover OAuth Authorization Server Metadata (RFC 8414 / OIDC).",
      );
    }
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
    const server = await this.repo.findByIdWithCredentials({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server) throw new LangfuseNotFoundError("MCP server not found");
    if (
      server.authType !== "OAUTH_SHARED" &&
      server.authType !== "OAUTH_USER"
    ) {
      throw new InvalidRequestError("This MCP server does not use OAuth.");
    }
    assertOAuthAccess(server.authType, params.session, params.organizationId);
    if (!defaultRedis) {
      throw new InvalidRequestError(
        "Redis is required to start OAuth authorization flows.",
      );
    }

    const callbackUrl = GatewayMcpOAuthService.getCallbackUrl();
    const expectedUrlOrigin = new URL(server.url).origin;
    const discovery = await this.discoverAuthorizationServer(server.url);
    const registration = await this.resolveClientRegistrationSingleFlight({
      organizationId: params.organizationId,
      serverId: server.id,
      expectedAuthType: server.authType,
      expectedUrlOrigin,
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
          serverUrlOrigin: expectedUrlOrigin,
          userId: params.session.user.id,
          authType: server.authType,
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
    assertOAuthAccess(pending.authType, params.session, pending.organizationId);

    const baseRedirectPath = buildGatewayMcpServerPath(
      pending.organizationId,
      pending.serverId,
      {
        tab:
          pending.authType === "OAUTH_SHARED"
            ? GATEWAY_MCP_DETAIL_TABS.settings
            : GATEWAY_MCP_DETAIL_TABS.connect,
      },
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

    const server = await this.repo.findByIdWithCredentials({
      organizationId: pending.organizationId,
      id: pending.serverId,
    });
    if (
      !server ||
      server.authType !== pending.authType ||
      new URL(server.url).origin !== pending.serverUrlOrigin ||
      server.oauthConfig?.clientId !== pending.clientId ||
      server.oauthConfig?.issuer !== pending.expectedIssuer
    ) {
      return errorRedirect("server_changed");
    }

    const serverSecrets = GatewayMcpOAuthService.decryptServerSecretPayload(
      server.encryptedCredential,
    );
    let tokenPayload: GatewayMcpOAuthTokenPayload;
    try {
      const tokens = await exchangeAuthorization(pending.expectedIssuer, {
        metadata: buildTokenMetadata({
          issuer: pending.expectedIssuer,
          tokenEndpoint: pending.tokenEndpoint,
          authMethod: pending.tokenEndpointAuthMethod,
          issSupported: pending.issSupported,
        }),
        clientInformation: buildClientInfo(
          pending.clientId,
          serverSecrets?.clientSecret ?? null,
        ),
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
        serverId: server.id,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return errorRedirect("token_exchange_failed");
    }

    const orgSession: OrgAuthedContext["session"] = {
      ...params.session,
      orgId: pending.organizationId,
    };
    const expectedServer = {
      urlOrigin: pending.serverUrlOrigin,
      clientId: pending.clientId,
      issuer: pending.expectedIssuer,
    };

    if (pending.authType === "OAUTH_SHARED") {
      const saved = await this.repo.updateSharedOAuthTokenIfServerMatches({
        organizationId: pending.organizationId,
        serverId: server.id,
        expectedServer,
        nextEncryptedCredential:
          GatewayMcpOAuthService.encryptServerSecretPayload({
            v: 1,
            kind: "oauth_server",
            clientSecret: serverSecrets?.clientSecret ?? null,
            token: tokenPayload,
          }),
        oauthConfigPatch: {
          connectedAt: new Date().toISOString(),
          tokenExpiresAt: tokenPayload.expiresAt
            ? new Date(tokenPayload.expiresAt).toISOString()
            : null,
          grantedScopes: tokenPayload.scope ?? null,
        },
      });
      if (!saved) return errorRedirect("server_changed");
      await Promise.all([
        invalidateGatewayMcpServerCache(pending.organizationId, [server.name]),
        invalidateGatewayMcpToolsCache(
          pending.organizationId,
          server.id,
          server.updatedAt.getTime(),
        ),
        clearRefreshBackoff(pending.organizationId, server.id),
      ]);
      await auditLog({
        session: orgSession,
        orgId: pending.organizationId,
        resourceType: "gatewayMcpServer",
        resourceId: server.id,
        action: "oauthConnect",
        after: {
          serverId: server.id,
          serverName: server.name,
          issuer: pending.expectedIssuer,
          hasExpiresAt: Boolean(tokenPayload.expiresAt),
        },
      });
    } else {
      const saved = await this.repo.upsertUserOAuthCredentialIfServerMatches({
        organizationId: pending.organizationId,
        serverId: server.id,
        userId: pending.userId,
        encryptedCredential:
          GatewayMcpOAuthService.encryptUserTokenPayload(tokenPayload),
        expiresAt: tokenPayload.expiresAt
          ? new Date(tokenPayload.expiresAt)
          : null,
        expectedServer,
      });
      if (!saved) return errorRedirect("server_changed");
      await Promise.all([
        invalidateGatewayMcpUserCredentialCache(
          pending.organizationId,
          server.id,
          server.updatedAt.getTime(),
          [pending.userId],
        ),
        invalidateGatewayMcpToolsCache(
          pending.organizationId,
          server.id,
          server.updatedAt.getTime(),
          { userId: pending.userId },
        ),
        clearRefreshBackoff(pending.organizationId, server.id, pending.userId),
      ]);
      await auditLog({
        session: orgSession,
        orgId: pending.organizationId,
        resourceType: "gatewayMcpUserCredential",
        resourceId: saved.id,
        action: "oauthConnect",
        after: {
          serverId: server.id,
          serverName: server.name,
          userId: pending.userId,
          issuer: pending.expectedIssuer,
        },
      });
    }

    return {
      redirectPath: appendQueryParams(baseRedirectPath, {
        oauth_status: "connected",
      }),
    };
  }

  async resolveAccessToken(params: {
    organizationId: string;
    server: {
      id: string;
      name: string;
      url: string;
      authType: "OAUTH_SHARED" | "OAUTH_USER";
      oauthConfig: GatewayMcpStoredOAuthConfig | null;
      encryptedCredential: string | null;
    };
    userId?: string;
    userEncryptedCredential?: string | null;
    isResolvePath: boolean;
  }): Promise<ResolvedOAuthAccessToken> {
    const currentToken =
      params.server.authType === "OAUTH_SHARED"
        ? (GatewayMcpOAuthService.decryptServerSecretPayload(
            params.server.encryptedCredential,
          )?.token ?? null)
        : GatewayMcpOAuthService.decryptUserTokenPayload(
            params.userEncryptedCredential ?? null,
          );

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

    const scopedUserId =
      params.server.authType === "OAUTH_USER" ? params.userId : undefined;
    if (
      !currentToken.refreshToken ||
      !params.server.oauthConfig?.tokenEndpoint ||
      !params.server.oauthConfig?.clientId ||
      (await hasRefreshBackoff(
        params.organizationId,
        params.server.id,
        scopedUserId,
      ))
    ) {
      return isUnexpired(currentToken)
        ? { status: "ready", accessToken: currentToken.accessToken }
        : { status: "missing" };
    }

    return this.refreshWithLock({
      organizationId: params.organizationId,
      server: params.server,
      userId: params.userId,
      currentToken,
      isResolvePath: params.isResolvePath,
    });
  }

  async disconnectSharedOAuth(params: {
    organizationId: string;
    serverId: string;
    session: OrgAuthedContext["session"];
  }): Promise<{ serverId: string; hasSharedCredential: false }> {
    const server = await this.repo.findByIdWithCredentials({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server) throw new LangfuseNotFoundError("MCP server not found");
    if (server.authType !== "OAUTH_SHARED") {
      throw new InvalidRequestError(
        "This MCP server does not use shared OAuth.",
      );
    }

    const { removedOAuth } = await this.repo.update({
      organizationId: params.organizationId,
      id: server.id,
      oauthConfigPatch: {
        connectedAt: null,
        tokenExpiresAt: null,
        grantedScopes: null,
      },
      transformEncryptedCredential: (currentEncrypted) => {
        const secrets =
          GatewayMcpOAuthService.decryptServerSecretPayload(currentEncrypted);
        return GatewayMcpOAuthService.encryptServerSecretPayload({
          v: 1,
          kind: "oauth_server",
          clientSecret: secrets?.clientSecret ?? null,
          token: null,
        });
      },
      captureRemovedOAuth: true,
    });

    await Promise.all([
      invalidateGatewayMcpServerCache(params.organizationId, [server.name]),
      invalidateGatewayMcpToolsCache(
        params.organizationId,
        server.id,
        server.updatedAt.getTime(),
      ),
      clearRefreshBackoff(params.organizationId, server.id),
    ]);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayMcpServer",
      resourceId: server.id,
      action: "oauthDisconnect",
      before: {
        serverId: server.id,
        serverName: server.name,
        hasSharedCredential: server.hasSharedCredential,
      },
    });

    this.scheduleRemovedOAuthRevocation({
      removedOAuth,
      revokeSharedToken: true,
      revokeUserTokens: false,
    });
    return { serverId: server.id, hasSharedCredential: false };
  }

  scheduleRemovedOAuthRevocation(params: {
    removedOAuth: RemovedOAuthCredentialsSnapshot | null;
    revokeSharedToken: boolean;
    revokeUserTokens: boolean;
  }): void {
    const { removedOAuth, revokeSharedToken, revokeUserTokens } = params;
    if (!removedOAuth?.oauthConfig) return;

    const oauthConfig = removedOAuth.oauthConfig;
    const serverSecrets = GatewayMcpOAuthService.decryptServerSecretPayload(
      removedOAuth.encryptedCredential,
    );
    const tokens: GatewayMcpOAuthTokenPayload[] = [];
    if (
      revokeSharedToken &&
      removedOAuth.authType === "OAUTH_SHARED" &&
      serverSecrets?.token
    ) {
      tokens.push(serverSecrets.token);
    }
    if (revokeUserTokens && removedOAuth.authType === "OAUTH_USER") {
      for (const encrypted of removedOAuth.userEncryptedCredentials) {
        const token = GatewayMcpOAuthService.decryptUserTokenPayload(encrypted);
        if (
          token &&
          (!oauthConfig.issuer || token.issuer === oauthConfig.issuer)
        ) {
          tokens.push(token);
        }
      }
    }
    if (tokens.length === 0) return;

    revokeTokensBatchBestEffort(
      oauthConfig,
      serverSecrets?.clientSecret ?? null,
      tokens,
    ).catch((error) => {
      logger.warn("Background MCP OAuth token revocation failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  private async resolveClientRegistrationSingleFlight(params: {
    organizationId: string;
    serverId: string;
    expectedAuthType: "OAUTH_SHARED" | "OAUTH_USER";
    expectedUrlOrigin: string;
    discovery: DiscoveredOAuthMetadata;
    callbackUrl: string;
  }) {
    const lockKey = oauthScopedKey(
      "register-lock",
      params.organizationId,
      params.serverId,
    );
    const lockToken = randomBytes(16).toString("base64url");
    let acquired = true;

    if (defaultRedis) {
      for (let attempt = 0; attempt < 20; attempt++) {
        acquired = await tryAcquireRedisLock(
          lockKey,
          lockToken,
          OAUTH_LOCK_TTL_SECONDS,
        );
        if (acquired) break;
        await sleep(150);
        const fresh = await this.repo.findByIdWithCredentials({
          organizationId: params.organizationId,
          id: params.serverId,
        });
        if (
          fresh?.oauthConfig?.clientId &&
          fresh.oauthConfig.issuer === params.discovery.issuer &&
          fresh.oauthConfig.tokenEndpointAuthMethod &&
          fresh.authType === params.expectedAuthType &&
          new URL(fresh.url).origin === params.expectedUrlOrigin
        ) {
          return {
            clientId: fresh.oauthConfig.clientId,
            tokenEndpointAuthMethod: fresh.oauthConfig.tokenEndpointAuthMethod,
            configuredScopes: fresh.oauthConfig.scopes,
          };
        }
      }
    }

    try {
      const freshServer = await this.repo.findByIdWithCredentials({
        organizationId: params.organizationId,
        id: params.serverId,
      });
      if (
        !freshServer ||
        freshServer.authType !== params.expectedAuthType ||
        new URL(freshServer.url).origin !== params.expectedUrlOrigin
      ) {
        throw new InvalidRequestError(
          "MCP server configuration changed while starting OAuth. Try again.",
        );
      }
      return await this.resolveClientRegistration({
        ...params,
        server: freshServer,
      });
    } finally {
      if (acquired) await releaseRedisLock(lockKey, lockToken);
    }
  }

  private async resolveClientRegistration(params: {
    organizationId: string;
    server: GatewayMcpServerWithCredentialsRecord;
    expectedAuthType: "OAUTH_SHARED" | "OAUTH_USER";
    expectedUrlOrigin: string;
    discovery: DiscoveredOAuthMetadata;
    callbackUrl: string;
  }): Promise<{
    clientId: string;
    tokenEndpointAuthMethod: GatewayMcpOAuthTokenAuthMethod;
    configuredScopes: string | null;
  }> {
    const existingConfig =
      params.server.oauthConfig ?? defaultStoredOAuthConfig("automatic");
    const serverSecrets = GatewayMcpOAuthService.decryptServerSecretPayload(
      params.server.encryptedCredential,
    );
    const isIssuerChanged =
      Boolean(existingConfig.issuer) &&
      existingConfig.issuer !== params.discovery.issuer;
    const { asMetadata } = params.discovery;
    const supportedAuth =
      asMetadata.token_endpoint_auth_methods_supported ?? [];

    const commitRegistration = async (options: {
      mode: "automatic" | "static";
      patch: Partial<GatewayMcpStoredOAuthConfig>;
      nextEncryptedCredential?: string | null;
      rebind?: boolean;
    }) => {
      const result = await this.repo.updateServerOAuthRegistrationIfMatches({
        organizationId: params.organizationId,
        serverId: params.server.id,
        expectedAuthType: params.expectedAuthType,
        expectedUrlOrigin: params.expectedUrlOrigin,
        expectedRegistrationMode: options.mode,
        clearUserCredentials:
          Boolean(options.rebind) && params.expectedAuthType === "OAUTH_USER",
        ...(options.nextEncryptedCredential !== undefined
          ? { nextEncryptedCredential: options.nextEncryptedCredential }
          : {}),
        oauthConfigPatch: {
          issuer: params.discovery.issuer,
          authorizationEndpoint: asMetadata.authorization_endpoint,
          tokenEndpoint: asMetadata.token_endpoint,
          revocationEndpoint: params.discovery.revocationEndpoint,
          resource: params.discovery.resource,
          authorizationResponseIssParameterSupported:
            asMetadata.authorization_response_iss_parameter_supported === true,
          ...options.patch,
          ...(options.rebind
            ? { connectedAt: null, tokenExpiresAt: null, grantedScopes: null }
            : {}),
        },
      });
      if (!result.updated) {
        throw new InvalidRequestError(
          "MCP server configuration changed while starting OAuth. Try again.",
        );
      }
      if (options.rebind) {
        await invalidateGatewayMcpServerCache(params.organizationId, [
          params.server.name,
        ]);
        this.scheduleRemovedOAuthRevocation({
          removedOAuth: result.removedOAuth,
          revokeSharedToken: params.expectedAuthType === "OAUTH_SHARED",
          revokeUserTokens: params.expectedAuthType === "OAUTH_USER",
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
      const authMethod = selectClientAuthMethod(
        buildClientInfo(
          existingConfig.clientId,
          serverSecrets?.clientSecret ?? null,
        ),
        supportedAuth,
      );
      await commitRegistration({
        mode: "static",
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

    // 1. Preserve an existing working DCR client on the same issuer so active
    //    member/shared tokens are not wiped if the AS later advertises CIMD.
    if (
      existingConfig.resolvedRegistrationType === "dcr" &&
      !isIssuerChanged &&
      existingConfig.issuer === params.discovery.issuer &&
      existingConfig.clientId
    ) {
      const authMethod =
        existingConfig.tokenEndpointAuthMethod ??
        selectClientAuthMethod(
          buildClientInfo(
            existingConfig.clientId,
            serverSecrets?.clientSecret ?? null,
          ),
          supportedAuth,
        );
      await commitRegistration({ mode: "automatic", patch: {} });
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
      await commitRegistration({
        mode: "automatic",
        rebind,
        ...(rebind ? { nextEncryptedCredential: null } : {}),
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

    const registered = await registerDynamicClient({
      registrationEndpoint: asMetadata.registration_endpoint,
      callbackUrl: params.callbackUrl,
      supportedAuthMethods: supportedAuth,
    });
    const dcrAuthMethod = selectClientAuthMethod(
      buildClientInfo(registered.clientId, registered.clientSecret),
      supportedAuth,
    );
    const rebind =
      isIssuerChanged ||
      (Boolean(existingConfig.clientId) &&
        existingConfig.clientId !== registered.clientId);

    await commitRegistration({
      mode: "automatic",
      rebind,
      nextEncryptedCredential:
        GatewayMcpOAuthService.encryptServerSecretPayload({
          v: 1,
          kind: "oauth_server",
          clientSecret: registered.clientSecret,
          token: null,
        }),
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

  private async refreshWithLock(params: {
    organizationId: string;
    server: {
      id: string;
      name: string;
      url: string;
      authType: "OAUTH_SHARED" | "OAUTH_USER";
    };
    userId?: string;
    currentToken: GatewayMcpOAuthTokenPayload;
    isResolvePath: boolean;
  }): Promise<ResolvedOAuthAccessToken> {
    const scopedUserId =
      params.server.authType === "OAUTH_USER" ? params.userId : undefined;
    const lockKey = oauthScopedKey(
      "refresh-lock",
      params.organizationId,
      params.server.id,
      scopedUserId,
    );
    const lockToken = randomBytes(16).toString("base64url");
    const acquired = await tryAcquireRedisLock(
      lockKey,
      lockToken,
      OAUTH_LOCK_TTL_SECONDS,
    );

    if (!acquired) {
      const maxAttempts = params.isResolvePath ? 24 : 34;
      const waitMs = params.isResolvePath ? 150 : 300;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        await sleep(waitMs);
        if (
          await hasRefreshBackoff(
            params.organizationId,
            params.server.id,
            scopedUserId,
          )
        ) {
          break;
        }
        const reloaded = await this.reloadFreshState(
          params.organizationId,
          params.server.id,
          params.server.authType,
          params.userId,
        );
        if (!reloaded?.token) return { status: "missing" };
        if (reloaded.token.accessToken !== params.currentToken.accessToken) {
          return { status: "ready", accessToken: reloaded.token.accessToken };
        }
      }
      return isUnexpired(params.currentToken)
        ? { status: "ready", accessToken: params.currentToken.accessToken }
        : { status: "missing" };
    }

    try {
      const latest = await this.reloadFreshState(
        params.organizationId,
        params.server.id,
        params.server.authType,
        params.userId,
      );
      if (
        !latest?.token ||
        !latest.oauthConfig?.issuer ||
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
        resourceUrlFromServerUrl(latest.serverUrl).toString();
      const timeoutMs = params.isResolvePath
        ? RESOLVE_REFRESH_TIMEOUT_MS
        : TOKEN_TIMEOUT_MS;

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
        const refreshedToken = toStoredTokenPayload(
          refreshed,
          latest.oauthConfig.issuer,
          resource,
          latest.token.refreshToken,
        );
        const saved = await this.saveOrClearToken(
          params.organizationId,
          params.server.id,
          params.server.authType,
          latest,
          params.userId,
          refreshedToken,
        );
        return saved
          ? { status: "ready", accessToken: refreshedToken.accessToken }
          : { status: "missing" };
      } catch (error) {
        if (
          error instanceof OAuthError &&
          PERMANENT_REFRESH_ERRORS.has(error.code)
        ) {
          logger.warn("Upstream MCP OAuth refresh permanently rejected", {
            organizationId: params.organizationId,
            serverId: params.server.id,
            errorCode: error.code,
          });
          await this.saveOrClearToken(
            params.organizationId,
            params.server.id,
            params.server.authType,
            latest,
            params.userId,
            null,
          );
          return { status: "missing" };
        }

        logger.warn("Upstream MCP OAuth refresh failed transiently", {
          organizationId: params.organizationId,
          serverId: params.server.id,
        });
        await setRefreshBackoff(
          params.organizationId,
          params.server.id,
          scopedUserId,
        );
        return isUnexpired(latest.token)
          ? { status: "ready", accessToken: latest.token.accessToken }
          : { status: "missing" };
      }
    } finally {
      await releaseRedisLock(lockKey, lockToken);
    }
  }

  private async reloadFreshState(
    organizationId: string,
    serverId: string,
    authType: "OAUTH_SHARED" | "OAUTH_USER",
    userId?: string,
  ) {
    const server = await this.repo.findByIdWithCredentials({
      organizationId,
      id: serverId,
    });
    if (!server || server.authType !== authType) return null;

    const serverSecrets = GatewayMcpOAuthService.decryptServerSecretPayload(
      server.encryptedCredential,
    );
    const base = {
      serverName: server.name,
      serverUrl: server.url,
      serverUpdatedAt: server.updatedAt.getTime(),
      oauthConfig: server.oauthConfig,
      clientSecret: serverSecrets?.clientSecret ?? null,
    };
    if (authType === "OAUTH_SHARED") {
      return {
        ...base,
        token: serverSecrets?.token ?? null,
        rawEncryptedCredential: server.encryptedCredential,
      };
    }
    if (!userId) return null;
    const encryptedUser = await this.repo.findUserEncryptedCredential({
      organizationId,
      serverId,
      userId,
    });
    return {
      ...base,
      token: GatewayMcpOAuthService.decryptUserTokenPayload(encryptedUser),
      rawEncryptedCredential: encryptedUser,
    };
  }

  private async saveOrClearToken(
    organizationId: string,
    serverId: string,
    authType: "OAUTH_SHARED" | "OAUTH_USER",
    latest: NonNullable<
      Awaited<ReturnType<GatewayMcpOAuthService["reloadFreshState"]>>
    >,
    userId: string | undefined,
    nextToken: GatewayMcpOAuthTokenPayload | null,
  ): Promise<boolean> {
    if (!latest.oauthConfig?.clientId || !latest.oauthConfig.issuer) {
      return false;
    }
    const urlOrigin = new URL(latest.serverUrl).origin;

    if (authType === "OAUTH_SHARED") {
      const ok = await this.repo.updateSharedOAuthTokenIfServerMatches({
        organizationId,
        serverId,
        expectedServer: {
          urlOrigin,
          clientId: latest.oauthConfig.clientId,
          issuer: latest.oauthConfig.issuer,
          previousEncryptedCredential: latest.rawEncryptedCredential,
        },
        nextEncryptedCredential:
          GatewayMcpOAuthService.encryptServerSecretPayload({
            v: 1,
            kind: "oauth_server",
            clientSecret: latest.clientSecret,
            token: nextToken,
          }),
        oauthConfigPatch: nextToken
          ? {
              tokenExpiresAt: nextToken.expiresAt
                ? new Date(nextToken.expiresAt).toISOString()
                : null,
              grantedScopes:
                nextToken.scope ?? latest.oauthConfig.grantedScopes,
            }
          : { connectedAt: null, tokenExpiresAt: null, grantedScopes: null },
      });
      if (ok) {
        await Promise.all([
          invalidateGatewayMcpServerCache(organizationId, [latest.serverName]),
          ...(nextToken
            ? []
            : [
                invalidateGatewayMcpToolsCache(
                  organizationId,
                  serverId,
                  latest.serverUpdatedAt,
                ),
              ]),
        ]);
      }
      return ok;
    }

    if (!userId || !latest.rawEncryptedCredential) return false;
    const ok = nextToken
      ? await this.repo.updateUserOAuthCredentialIfUnchanged({
          organizationId,
          serverId,
          userId,
          previousEncryptedCredential: latest.rawEncryptedCredential,
          nextEncryptedCredential:
            GatewayMcpOAuthService.encryptUserTokenPayload(nextToken),
          expiresAt: nextToken.expiresAt ? new Date(nextToken.expiresAt) : null,
          expectedServer: { urlOrigin, issuer: latest.oauthConfig.issuer },
        })
      : await this.repo.deleteUserOAuthCredentialIfUnchanged({
          organizationId,
          serverId,
          userId,
          previousEncryptedCredential: latest.rawEncryptedCredential,
        });
    if (ok) {
      await Promise.all([
        invalidateGatewayMcpUserCredentialCache(
          organizationId,
          serverId,
          latest.serverUpdatedAt,
          [userId],
        ),
        ...(nextToken
          ? []
          : [
              invalidateGatewayMcpToolsCache(
                organizationId,
                serverId,
                latest.serverUpdatedAt,
                { userId },
              ),
            ]),
      ]);
    }
    return ok;
  }
}

export function defaultStoredOAuthConfig(
  registrationMode: "automatic" | "static",
): GatewayMcpStoredOAuthConfig {
  return {
    registrationMode,
    clientId: null,
    hasClientSecret: false,
    scopes: null,
    tokenEndpointAuthMethod: null,
    resolvedRegistrationType: null,
    issuer: null,
    authorizationEndpoint: null,
    tokenEndpoint: null,
    revocationEndpoint: null,
    resource: null,
    authorizationResponseIssParameterSupported: false,
    connectedAt: null,
    tokenExpiresAt: null,
    grantedScopes: null,
  };
}

function decryptJsonSchema<T>(
  encrypted: string | null,
  schema: z.ZodType<T>,
): T | null {
  if (!encrypted) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(decrypt(encrypted)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function assertOAuthAccess(
  authType: "OAUTH_SHARED" | "OAUTH_USER",
  session: OrgAuthedContext["session"],
  orgId: string,
): void {
  if (authType === "OAUTH_SHARED") {
    requireGatewayMcpAdmin({ session, orgId });
  } else {
    requireGatewayMcpInvoke({ session, orgId });
  }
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

async function registerDynamicClient(params: {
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

async function probeMcpServerChallenge(
  serverUrl: string,
  fetchFn: typeof fetch,
): Promise<{ resourceMetadataUrl?: URL; scope?: string }> {
  try {
    const response = await fetchFn(serverUrl, {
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
    await response.body?.cancel().catch(() => {});
    if (response.status === 401) return extractWWWAuthenticateParams(response);
  } catch {
    // Fall back to RFC 9728 well-known discovery paths.
  }
  return {};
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

async function revokeTokensBatchBestEffort(
  oauthConfig: GatewayMcpStoredOAuthConfig,
  clientSecret: string | null,
  tokens: readonly GatewayMcpOAuthTokenPayload[],
): Promise<void> {
  const { revocationEndpoint, clientId } = oauthConfig;
  if (!revocationEndpoint || !clientId) return;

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

function isValidPublicCimdUrl(rawUrl: string): boolean {
  try {
    validateClientMetadataUrl(rawUrl);
    return !LOCALHOST_HOST_PATTERN.test(new URL(rawUrl).hostname);
  } catch {
    return false;
  }
}

function oauthScopedKey(
  kind: "register-lock" | "refresh-lock" | "refresh-backoff",
  organizationId: string,
  serverId: string,
  userId?: string,
): string {
  return userId
    ? `ai-gateway:mcp-oauth:${kind}:${organizationId}:${serverId}:u:${userId}`
    : `ai-gateway:mcp-oauth:${kind}:${organizationId}:${serverId}`;
}

async function tryAcquireRedisLock(
  key: string,
  token: string,
  ttlSeconds: number,
): Promise<boolean> {
  if (!defaultRedis) return true;
  try {
    return (
      (await defaultRedis.set(key, token, "EX", ttlSeconds, "NX")) === "OK"
    );
  } catch {
    return true;
  }
}

async function releaseRedisLock(key: string, token: string): Promise<void> {
  if (!defaultRedis) return;
  await defaultRedis.eval(RELEASE_LOCK_LUA, 1, key, token).catch(() => {});
}

async function hasRefreshBackoff(
  orgId: string,
  serverId: string,
  userId?: string,
): Promise<boolean> {
  if (!defaultRedis) return false;
  return defaultRedis
    .get(oauthScopedKey("refresh-backoff", orgId, serverId, userId))
    .then((v) => v !== null)
    .catch(() => false);
}

async function setRefreshBackoff(
  orgId: string,
  serverId: string,
  userId?: string,
): Promise<void> {
  if (!defaultRedis) return;
  await defaultRedis
    .set(
      oauthScopedKey("refresh-backoff", orgId, serverId, userId),
      "1",
      "EX",
      OAUTH_REFRESH_BACKOFF_TTL_SECONDS,
    )
    .catch(() => {});
}

async function clearRefreshBackoff(
  orgId: string,
  serverId: string,
  userId?: string,
): Promise<void> {
  if (!defaultRedis) return;
  await defaultRedis
    .del(oauthScopedKey("refresh-backoff", orgId, serverId, userId))
    .catch(() => {});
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
