import {
  auth as mcpAuth,
  exchangeAuthorization,
  type OAuthClientInformationMixed,
  type OAuthDiscoveryState,
  type OAuthTokens,
  selectClientAuthMethod,
  validateAuthorizationResponseIssuer,
} from "@modelcontextprotocol/client";
import {
  ForbiddenError,
  InvalidRequestError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { logger, redis as defaultRedis } from "@langfuse/shared/src/server";
import { randomBytes, timingSafeEqual } from "crypto";
import { z } from "zod/v4";

import { GATEWAY_MCP_OAUTH_CALLBACK_PATH } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { GATEWAY_MCP_DETAIL_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { requireGatewayMcpInvoke } from "@/src/features/ai-gateway/server/gatewayAccess";
import { GatewayMcpServerRepository } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerRepository";
import { GatewayMcpUserCredentialRepository } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpUserCredentialRepository";
import { invalidateGatewayMcpToolsCache } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpToolCatalogService";
import {
  invalidateGatewayMcpServerCache,
  invalidateGatewayMcpUserCredentialCache,
} from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type { GatewayMcpStoredOAuthConfig } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { hasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import {
  buildBaseClientMetadata,
  buildClientInfo,
  buildProductUrl,
  createOAuthFetch,
  decryptOAuthClientSecret,
  defaultStoredOAuthConfig,
  encryptOAuthClientSecret,
  encryptUserOAuthToken,
  getClientMetadataUrl,
  isValidPublicCimdUrl,
  matchesServerResource,
  probeMcpChallenge,
  rethrowOAuthFlowError,
  revokeTokensBestEffort,
  toStoredTokenPayload,
  type ValidatedOAuthDiscovery,
  validateDiscovery,
  validateResourceUrl,
} from "./gatewayMcpOAuthProtocol";
import { scheduleRemovedOAuthRevocation } from "./gatewayMcpOAuthTokenService";

const OAUTH_STATE_TTL_SECONDS = 10 * 60;
const DISCOVERY_TIMEOUT_MS = 10_000;
const TOKEN_TIMEOUT_MS = 10_000;

const CONSUME_MATCHING_STATE_LUA = `
local v = redis.call("GET", KEYS[1])
if v == ARGV[1] then
  redis.call("DEL", KEYS[1])
  return 1
end
return 0
`;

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

export class GatewayMcpOAuthFlowService {
  private readonly repo: GatewayMcpServerRepository;
  private readonly credentialRepo: GatewayMcpUserCredentialRepository;

  constructor(prisma: PrismaClient) {
    this.repo = new GatewayMcpServerRepository(prisma);
    this.credentialRepo = new GatewayMcpUserCredentialRepository(prisma);
  }

  static getCallbackUrl(): string {
    return buildProductUrl(GATEWAY_MCP_OAUTH_CALLBACK_PATH);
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

    const callbackUrl = GatewayMcpOAuthFlowService.getCallbackUrl();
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

    if (isRebind) {
      const canManageGateway = hasOrganizationAccess({
        session: params.session,
        organizationId: params.organizationId,
        scope: "gateway:manage",
      });
      if (!canManageGateway) {
        throw new ForbiddenError(
          "This MCP server's OAuth authorization server changed. Ask an organization admin to reconnect or update the server.",
        );
      }
    }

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
      await auditLog({
        session: params.session,
        orgId: params.organizationId,
        resourceType: "gatewayMcpServer",
        resourceId: server.id,
        action: isRebind ? "oauthRebind" : "oauthRegister",
        before: {
          issuer: existing.issuer,
          clientId: existing.clientId,
          resolvedRegistrationType: existing.resolvedRegistrationType,
        },
        after: {
          issuer: nextOAuthConfig.issuer,
          clientId: nextOAuthConfig.clientId,
          resolvedRegistrationType: nextOAuthConfig.resolvedRegistrationType,
          clearedUserCredentialCount: saved.removedUserCredentials.length,
        },
      });

      if (isRebind) {
        scheduleRemovedOAuthRevocation({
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
    const parsedState = parsePendingOAuthState(rawState);
    if (!parsedState) {
      throw new InvalidRequestError(
        "OAuth authorization state is invalid or expired. Try connecting again.",
      );
    }
    const pending = parsedState;

    // Verify browser binding, initiating user, and RBAC BEFORE consuming the
    // single-use state key so an unverified/foreign caller cannot DoS a victim's flow.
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

    const consumed = await defaultRedis.eval(
      CONSUME_MATCHING_STATE_LUA,
      1,
      stateKey,
      rawState!,
    );
    if (consumed !== 1) {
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

    // RFC 9207: validate `iss` before inspecting error params or redeeming code.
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
      !oauthConfig ||
      new URL(server.url).origin !== pending.serverUrlOrigin ||
      !matchesServerResource(resource, server.url) ||
      oauthConfig.clientId !== pending.clientId ||
      oauthConfig.issuer !== expectedIssuer ||
      (oauthConfig.scopes ?? null) !== pending.scopes
    ) {
      return redirect({ oauth_status: "error", oauth_error: "server_changed" });
    }

    const clientSecret = decryptOAuthClientSecret(server.encryptedCredential);
    let exchanged: OAuthTokens;
    try {
      exchanged = await exchangeAuthorization(expectedIssuer, {
        metadata: pending.discoveryState.authorizationServerMetadata,
        clientInformation: buildClientInfo(pending.clientId, clientSecret),
        authorizationCode: params.codeParam,
        iss: params.issParam,
        codeVerifier: pending.codeVerifier,
        redirectUri: pending.redirectUri,
        resource: new URL(resource),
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
    const saved = await this.credentialRepo.upsertIfServerMatches({
      organizationId: pending.organizationId,
      serverId: server.id,
      userId: pending.userId,
      expectedAuthType: "OAUTH_USER",
      expectedUpdatedAt: server.updatedAt,
      encryptedCredential: encryptUserOAuthToken(tokenPayload),
      expiresAt: tokenPayload.expiresAt
        ? new Date(tokenPayload.expiresAt)
        : null,
    });
    if (!saved) {
      revokeTokensBestEffort(oauthConfig, clientSecret, [tokenPayload]).catch(
        () => {},
      );
      return redirect({
        oauth_status: "error",
        oauth_error: "server_changed",
      });
    }
    const updatedAt = server.updatedAt.getTime();
    await Promise.all([
      invalidateGatewayMcpUserCredentialCache(
        pending.organizationId,
        server.id,
        updatedAt,
        [pending.userId],
      ),
      invalidateGatewayMcpToolsCache(
        pending.organizationId,
        server.id,
        updatedAt,
        { userId: pending.userId },
      ),
    ]);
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

function safeStringEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
