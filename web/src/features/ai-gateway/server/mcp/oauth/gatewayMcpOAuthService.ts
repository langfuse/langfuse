import { randomBytes, timingSafeEqual } from "node:crypto";

import { InvalidRequestError, LangfuseNotFoundError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { logger, redis as defaultRedis } from "@langfuse/shared/src/server";
import { z } from "zod/v4";

import {
  GATEWAY_MCP_OAUTH_CALLBACK_PATH,
  GATEWAY_MCP_OAUTH_CLIENT_METADATA_PATH,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import {
  GatewayMcpServerRepository,
  type GatewayMcpServerWithCredentialsRecord,
  type RemovedOAuthCredentialsSnapshot,
} from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerRepository";
import { invalidateGatewayMcpServerCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type {
  GatewayMcpOAuthTokenAuthMethod,
  GatewayMcpPublicOAuthConfig,
  GatewayMcpStoredOAuthConfig,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import { getProductBaseUrl } from "@/src/utils/base-url";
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
import {
  decryptServerSecretPayload,
  decryptUserTokenPayload,
  defaultStoredOAuthConfig,
  encryptServerSecretPayload,
  encryptUserTokenPayload,
  type GatewayMcpOAuthServerSecretPayload,
  getOAuthTokenStore,
} from "./oauthTokenStore";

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

export type ResolvedOAuthAccessToken =
  | { status: "ready"; accessToken: string }
  | { status: "missing" };

export class GatewayMcpOAuthService {
  private readonly prisma: PrismaClient;
  private readonly repo: GatewayMcpServerRepository;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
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
      connectedAt: stored.connectedAt,
      tokenExpiresAt: stored.tokenExpiresAt,
      grantedScopes: stored.grantedScopes,
    };
  }

  static encryptServerSecretPayload(
    payload: GatewayMcpOAuthServerSecretPayload,
  ): string {
    return encryptServerSecretPayload(payload);
  }

  static decryptServerSecretPayload(
    encrypted: string | null,
  ): GatewayMcpOAuthServerSecretPayload | null {
    return decryptServerSecretPayload(encrypted);
  }

  static encryptUserTokenPayload(payload: GatewayMcpOAuthTokenPayload): string {
    return encryptUserTokenPayload(payload);
  }

  static decryptUserTokenPayload(
    encrypted: string | null,
  ): GatewayMcpOAuthTokenPayload | null {
    return decryptUserTokenPayload(encrypted);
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

    const store = getOAuthTokenStore(server.authType);
    store.assertAccess(params.session, params.organizationId);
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
      authType: server.authType,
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

    const store = getOAuthTokenStore(pending.authType);
    store.assertAccess(params.session, pending.organizationId);

    const baseRedirectPath = buildGatewayMcpServerPath(
      pending.organizationId,
      pending.serverId,
      { tab: store.returnTab },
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

    const ctx = await store.load(
      this.prisma,
      pending.organizationId,
      pending.serverId,
      pending.userId,
    );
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

    const { auditResourceType, auditResourceId } = await store.save(
      this.prisma,
      ctx,
      tokenPayload,
      { markConnected: true },
    );
    await auditLog({
      session: { ...params.session, orgId: pending.organizationId },
      orgId: pending.organizationId,
      resourceType: auditResourceType,
      resourceId: auditResourceId,
      action: "oauthConnect",
      after: {
        serverId: ctx.server.id,
        serverName: ctx.server.name,
        userId: pending.authType === "OAUTH_USER" ? pending.userId : undefined,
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
      name: string;
      url: string;
      authType: "OAUTH_SHARED" | "OAUTH_USER";
      oauthConfig: GatewayMcpStoredOAuthConfig | null;
      encryptedCredential: string | null;
    };
    userId?: string;
    userEncryptedCredential?: string | null;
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
    const store = getOAuthTokenStore(params.server.authType);
    const currentToken = store.readToken({
      serverEncryptedCredential: params.server.encryptedCredential,
      userEncryptedCredential: params.userEncryptedCredential,
    });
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
      authType: params.server.authType,
      userId: params.userId,
      currentToken,
      timeoutMs: params.isResolvePath
        ? RESOLVE_REFRESH_TIMEOUT_MS
        : TOKEN_REFRESH_TIMEOUT_MS,
    });
  }

  async disconnectSharedOAuth(params: {
    organizationId: string;
    serverId: string;
    session: OrgAuthedContext["session"];
  }): Promise<{ serverId: string; hasSharedCredential: false }> {
    const store = getOAuthTokenStore("OAUTH_SHARED");
    const ctx = await store.load(
      this.prisma,
      params.organizationId,
      params.serverId,
    );
    if (!ctx) {
      const exists = await this.repo.findById({
        organizationId: params.organizationId,
        id: params.serverId,
      });
      if (!exists) throw new LangfuseNotFoundError("MCP server not found");
      throw new InvalidRequestError(
        "This MCP server does not use shared OAuth.",
      );
    }

    await store.clear(this.prisma, ctx);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayMcpServer",
      resourceId: ctx.server.id,
      action: "oauthDisconnect",
      before: {
        serverId: ctx.server.id,
        serverName: ctx.server.name,
        hasSharedCredential: ctx.server.hasSharedCredential,
      },
    });

    if (ctx.token) {
      this.scheduleRemovedOAuthRevocation({
        removedOAuth: {
          authType: "OAUTH_SHARED",
          oauthConfig: ctx.oauthConfig,
          encryptedCredential: ctx.server.encryptedCredential,
          userEncryptedCredentials: [],
        },
        revokeSharedToken: true,
        revokeUserTokens: false,
      });
    }
    return { serverId: ctx.server.id, hasSharedCredential: false };
  }

  scheduleRemovedOAuthRevocation(params: {
    removedOAuth: RemovedOAuthCredentialsSnapshot | null;
    revokeSharedToken: boolean;
    revokeUserTokens: boolean;
  }): void {
    const { removedOAuth, revokeSharedToken, revokeUserTokens } = params;
    if (!removedOAuth?.oauthConfig) return;

    const oauthConfig = removedOAuth.oauthConfig;
    const serverSecrets = decryptServerSecretPayload(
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
        const token = decryptUserTokenPayload(encrypted);
        if (
          token &&
          (!oauthConfig.issuer || token.issuer === oauthConfig.issuer)
        ) {
          tokens.push(token);
        }
      }
    }
    if (tokens.length === 0) return;

    revokeTokensBestEffort(
      oauthConfig,
      serverSecrets?.clientSecret ?? null,
      tokens,
    ).catch((error) => {
      logger.warn("Background MCP OAuth token revocation failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  private async resolveClientRegistration(params: {
    organizationId: string;
    server: GatewayMcpServerWithCredentialsRecord;
    authType: "OAUTH_SHARED" | "OAUTH_USER";
    discovery: DiscoveredOAuthMetadata;
    callbackUrl: string;
  }): Promise<{
    clientId: string;
    tokenEndpointAuthMethod: GatewayMcpOAuthTokenAuthMethod;
    configuredScopes: string | null;
  }> {
    const existingConfig =
      params.server.oauthConfig ?? defaultStoredOAuthConfig("automatic");
    const serverSecrets = decryptServerSecretPayload(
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
      nextEncryptedCredential?: string | null;
      rebind?: boolean;
    }) => {
      const priorUserCreds =
        options.rebind && params.authType === "OAUTH_USER"
          ? await this.prisma.gatewayMcpUserCredential.findMany({
              where: {
                organizationId: params.organizationId,
                serverId: params.server.id,
              },
              select: { encryptedCredential: true },
            })
          : [];

      await this.prisma.gatewayMcpServer.update({
        where: { id: params.server.id, organizationId: params.organizationId },
        data: {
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
            ...(options.rebind
              ? { connectedAt: null, tokenExpiresAt: null, grantedScopes: null }
              : {}),
          },
          ...(options.nextEncryptedCredential !== undefined
            ? { encryptedCredential: options.nextEncryptedCredential }
            : {}),
          ...(options.rebind && params.authType === "OAUTH_USER"
            ? { userCredentials: { deleteMany: {} } }
            : {}),
        },
        select: { id: true },
      });

      if (options.rebind) {
        await invalidateGatewayMcpServerCache(params.organizationId, [
          params.server.name,
        ]);
        this.scheduleRemovedOAuthRevocation({
          removedOAuth: {
            authType: params.authType,
            oauthConfig: existingConfig,
            encryptedCredential: params.server.encryptedCredential,
            userEncryptedCredentials: priorUserCreds.map(
              (row) => row.encryptedCredential,
            ),
          },
          revokeSharedToken: params.authType === "OAUTH_SHARED",
          revokeUserTokens: params.authType === "OAUTH_USER",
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
        serverSecrets?.clientSecret ?? null,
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
          serverSecrets?.clientSecret ?? null,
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
      nextEncryptedCredential: encryptServerSecretPayload({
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

  private async refreshWithMutex(params: {
    organizationId: string;
    serverId: string;
    authType: "OAUTH_SHARED" | "OAUTH_USER";
    userId?: string;
    currentToken: GatewayMcpOAuthTokenPayload;
    timeoutMs: number;
  }): Promise<ResolvedOAuthAccessToken> {
    const store = getOAuthTokenStore(params.authType);
    const lockKey = store.lockKey(
      params.organizationId,
      params.serverId,
      params.userId,
    );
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
      const reloaded = await store.load(
        this.prisma,
        params.organizationId,
        params.serverId,
        params.userId,
      );
      if (reloaded?.token && isUnexpired(reloaded.token)) {
        return { status: "ready", accessToken: reloaded.token.accessToken };
      }
      return isUnexpired(params.currentToken)
        ? { status: "ready", accessToken: params.currentToken.accessToken }
        : { status: "missing" };
    }

    try {
      const latest = await store.load(
        this.prisma,
        params.organizationId,
        params.serverId,
        params.userId,
      );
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

      if (result.ok) {
        await store.save(this.prisma, latest, result.token);
        return { status: "ready", accessToken: result.token.accessToken };
      }

      if (result.permanent) {
        logger.warn("Upstream MCP OAuth refresh permanently rejected", {
          organizationId: params.organizationId,
          serverId: params.serverId,
          errorCode: result.errorCode,
        });
        await store.clear(this.prisma, latest);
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
