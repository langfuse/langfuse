import {
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { MAX_TIME_SERIES_BREAKDOWN_VALUES } from "@langfuse/shared/query";
import { Prisma, type PrismaClient } from "@langfuse/shared/src/db";
import {
  type GatewayGuardrailTimeBucket,
  getGatewayMcpCallsTimeSeriesFromEvents,
  validateLlmConnectionBaseURL,
} from "@langfuse/shared/src/server";

import { env } from "@/src/env.mjs";
import {
  GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION,
  GATEWAY_MCP_SERVER_NAME_ERRORS,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { getGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getGatewayBaseUrl";
import { getGatewayMcpServerNameError } from "@/src/features/ai-gateway/fns/getGatewayMcpServerNameError";
import { GatewayConfigService } from "@/src/features/ai-gateway/server/config/gatewayConfigService";
import { invalidateGatewayMcpServerCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import {
  GatewayMcpAuthHeaderNameSchema,
  GatewayMcpAuthHeaderPrefixSchema,
  GatewayMcpServerUrlSchema,
  type GatewayMcpAuthType,
  type GatewayMcpCapability,
  GatewayMcpOAuthClientIdSchema,
  GatewayMcpOAuthClientSecretSchema,
  type GatewayMcpOAuthRegistrationMode,
  GatewayMcpOAuthScopesSchema,
  GatewayMcpOAuthTokenUrlSchema,
  type GatewayMcpServerRow,
  type GatewayMcpStoredOAuthConfig,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import { getProductBaseUrl } from "@/src/utils/base-url";
import { GatewayMcpCredentialService } from "./gatewayMcpCredentialService";
import {
  defaultStoredOAuthConfig,
  encryptOAuthClientSecret,
} from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthRepository";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
import {
  type GatewayMcpServerRecord,
  GatewayMcpServerRepository,
  type GatewayMcpServerWithCredentialsRecord,
} from "./gatewayMcpServerRepository";

const DUPLICATE_NAME_MESSAGE = GATEWAY_MCP_SERVER_NAME_ERRORS.duplicate;

type GatewayMcpTimeSeriesSelection =
  | { type: "ids"; ids: string[] }
  | { type: "matching"; searchQuery?: string };

type ResolvedAuthWriteConfig = {
  authType: GatewayMcpAuthType;
  authHeaderName: string | null;
  authHeaderPrefix: string | null;
  oauthConfig?: GatewayMcpStoredOAuthConfig | null;
  encryptedCredential?: string | null;
  clearUserCredentials: boolean;
  authChanged: boolean;
};

export class GatewayMcpServerService {
  private readonly repo: GatewayMcpServerRepository;
  private readonly configService: GatewayConfigService;
  private readonly credentialService: GatewayMcpCredentialService;
  private readonly oauthService: GatewayMcpOAuthService;

  constructor(prisma: PrismaClient) {
    this.repo = new GatewayMcpServerRepository(prisma);
    this.configService = new GatewayConfigService(prisma);
    this.credentialService = new GatewayMcpCredentialService(prisma);
    this.oauthService = new GatewayMcpOAuthService(prisma);
  }

  private getGatewayBaseUrl(): string {
    return getGatewayBaseUrl(
      getProductBaseUrl(),
      env.LANGFUSE_AI_GATEWAY_PUBLIC_URL,
    );
  }

  async list(params: {
    organizationId: string;
    userId?: string;
    searchQuery?: string;
    page: number;
    limit: number;
  }): Promise<{
    servers: GatewayMcpServerRow[];
    totalCount: number;
    organizationCount: number;
    gatewayBaseUrl: string;
    oauthCallbackUrl: string;
  }> {
    const [{ servers, totalCount }, organizationCount] = await Promise.all([
      this.repo.list(params),
      params.searchQuery
        ? this.repo.countByOrganization(params.organizationId)
        : Promise.resolve(null),
    ]);
    return {
      servers: servers.map(toRow),
      totalCount,
      organizationCount: organizationCount ?? totalCount,
      gatewayBaseUrl: this.getGatewayBaseUrl(),
      oauthCallbackUrl: GatewayMcpOAuthService.getCallbackUrl(),
    };
  }

  async getById(params: {
    organizationId: string;
    id: string;
    userId?: string;
  }): Promise<{
    server: GatewayMcpServerRow;
    gatewayBaseUrl: string;
    oauthCallbackUrl: string;
  }> {
    const existing = await this.repo.findById({
      organizationId: params.organizationId,
      id: params.id,
      userId: params.userId,
    });
    if (!existing) {
      throw new LangfuseNotFoundError("MCP server not found");
    }
    return {
      server: toRow(existing),
      gatewayBaseUrl: this.getGatewayBaseUrl(),
      oauthCallbackUrl: GatewayMcpOAuthService.getCallbackUrl(),
    };
  }

  async listMatching(params: {
    organizationId: string;
    searchQuery?: string;
  }): Promise<{ id: string; name: string }[]> {
    return this.repo.listMatching(params);
  }

  async getCallsTimeSeries(params: {
    organizationId: string;
    fromTimestamp: Date;
    toTimestamp: Date;
    granularity: GatewayGuardrailTimeBucket;
    selection?: GatewayMcpTimeSeriesSelection;
  }) {
    const recordingProjectId = await this.configService.getRecordingProjectId(
      params.organizationId,
    );
    if (!recordingProjectId) {
      throw new InvalidRequestError("Gateway requests are not recorded");
    }

    const serverIds = await this.resolveTimeSeriesServerIds(
      params.organizationId,
      params.selection,
    );
    const groupByServer =
      serverIds !== undefined &&
      serverIds.length > 0 &&
      serverIds.length <= MAX_TIME_SERIES_BREAKDOWN_VALUES;

    const points = await getGatewayMcpCallsTimeSeriesFromEvents({
      projectId: recordingProjectId,
      fromTimestamp: params.fromTimestamp,
      toTimestamp: params.toTimestamp,
      granularity: params.granularity,
      serverIds,
      groupByServer,
    });

    return { groupByServer, points };
  }

  private async resolveTimeSeriesServerIds(
    organizationId: string,
    selection: GatewayMcpTimeSeriesSelection | undefined,
  ): Promise<string[] | undefined> {
    if (!selection) return undefined;
    if (selection.type === "ids") return [...new Set(selection.ids)];
    const matching = await this.repo.listMatching({
      organizationId,
      searchQuery: selection.searchQuery,
    });
    return matching.map(({ id }) => id);
  }

  async create(params: {
    organizationId: string;
    name: string;
    url: string;
    authType?: GatewayMcpAuthType;
    authHeaderName?: string | null;
    authHeaderPrefix?: string | null;
    authHeaderValue?: string;
    oauthRegistrationMode?: GatewayMcpOAuthRegistrationMode;
    oauthClientId?: string | null;
    oauthClientSecret?: string;
    oauthScopes?: string | null;
    oauthTokenUrl?: string | null;
    disabledCapabilities?: GatewayMcpCapability[];
    session: OrgAuthedContext["session"];
  }): Promise<GatewayMcpServerRow> {
    const normalizedName = validateServerName(params.name);
    const normalizedUrl = await validateMcpServerUrl(params.url);
    const normalizedTokenUrl = await validateOptionalOAuthTokenUrl(
      params.oauthTokenUrl,
    );
    const disabledCapabilities = dedupeCapabilities(
      params.disabledCapabilities ?? [],
    );
    const authConfig = this.resolveAuthWriteConfig({
      authType: params.authType ?? "NONE",
      authHeaderName: params.authHeaderName,
      authHeaderPrefix: params.authHeaderPrefix,
      authHeaderValue: params.authHeaderValue,
      oauthRegistrationMode: params.oauthRegistrationMode,
      oauthClientId: params.oauthClientId,
      oauthClientSecret: params.oauthClientSecret,
      oauthScopes: params.oauthScopes,
      oauthTokenUrl: normalizedTokenUrl,
      isUrlOriginChanged: false,
    });

    if (
      authConfig.authType === "API_KEY_SHARED" &&
      authConfig.authHeaderName &&
      params.authHeaderValue !== undefined
    ) {
      await this.credentialService.verifyHeader({
        url: normalizedUrl,
        header: this.credentialService.buildHeader({
          headerName: authConfig.authHeaderName,
          headerPrefix: authConfig.authHeaderPrefix,
          secretValue: params.authHeaderValue,
        }),
      });
    }

    const existingCount = await this.repo.countByOrganization(
      params.organizationId,
    );
    if (existingCount >= GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION) {
      throw new InvalidRequestError(
        `Organizations can have at most ${GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION} MCP servers`,
      );
    }

    let created: GatewayMcpServerRecord;
    try {
      created = await this.repo.create({
        organizationId: params.organizationId,
        name: normalizedName,
        url: normalizedUrl,
        authType: authConfig.authType,
        authHeaderName: authConfig.authHeaderName,
        authHeaderPrefix: authConfig.authHeaderPrefix,
        oauthConfig: authConfig.oauthConfig,
        encryptedCredential: authConfig.encryptedCredential ?? null,
        disabledCapabilities,
        createdBy: params.session.user.id,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new LangfuseConflictError(DUPLICATE_NAME_MESSAGE);
      }
      throw error;
    }

    await invalidateGatewayMcpServerCache(params.organizationId, [
      created.name,
    ]);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayMcpServer",
      resourceId: created.id,
      action: "create",
      after: toAuditPayload(created),
    });

    return toRow(created);
  }

  async update(params: {
    organizationId: string;
    id: string;
    name?: string;
    url?: string;
    authType?: GatewayMcpAuthType;
    authHeaderName?: string | null;
    authHeaderPrefix?: string | null;
    authHeaderValue?: string;
    oauthRegistrationMode?: GatewayMcpOAuthRegistrationMode;
    oauthClientId?: string | null;
    oauthClientSecret?: string;
    oauthScopes?: string | null;
    oauthTokenUrl?: string | null;
    disabledCapabilities?: GatewayMcpCapability[];
    session: OrgAuthedContext["session"];
  }): Promise<GatewayMcpServerRow> {
    const existing = await this.repo.findByIdWithCredentials({
      organizationId: params.organizationId,
      id: params.id,
    });
    if (!existing) {
      throw new LangfuseNotFoundError("MCP server not found");
    }

    const normalizedName =
      params.name !== undefined ? validateServerName(params.name) : undefined;
    const normalizedUrl =
      params.url !== undefined
        ? await validateMcpServerUrl(params.url)
        : undefined;
    const normalizedTokenUrl =
      params.oauthTokenUrl !== undefined
        ? await validateOptionalOAuthTokenUrl(params.oauthTokenUrl)
        : undefined;
    const disabledCapabilities =
      params.disabledCapabilities !== undefined
        ? dedupeCapabilities(params.disabledCapabilities)
        : undefined;
    const isUrlOriginChanged =
      normalizedUrl !== undefined &&
      new URL(normalizedUrl).origin !== new URL(existing.url).origin;

    const authConfig = this.resolveAuthWriteConfig({
      existing,
      authType: params.authType,
      authHeaderName: params.authHeaderName,
      authHeaderPrefix: params.authHeaderPrefix,
      authHeaderValue: params.authHeaderValue,
      oauthRegistrationMode: params.oauthRegistrationMode,
      oauthClientId: params.oauthClientId,
      oauthClientSecret: params.oauthClientSecret,
      oauthScopes: params.oauthScopes,
      oauthTokenUrl: normalizedTokenUrl,
      isUrlOriginChanged,
    });

    const targetUrl = normalizedUrl ?? existing.url;
    if (
      authConfig.authType === "API_KEY_SHARED" &&
      authConfig.authHeaderName &&
      (authConfig.authChanged || targetUrl !== existing.url)
    ) {
      const headerToVerify =
        params.authHeaderValue !== undefined
          ? this.credentialService.buildHeader({
              headerName: authConfig.authHeaderName,
              headerPrefix: authConfig.authHeaderPrefix,
              secretValue: params.authHeaderValue,
            })
          : this.credentialService.decryptHeader({
              encryptedCredential: existing.encryptedCredential,
              headerName: authConfig.authHeaderName,
              headerPrefix: authConfig.authHeaderPrefix,
            });
      if (headerToVerify) {
        await this.credentialService.verifyHeader({
          url: targetUrl,
          header: headerToVerify,
        });
      }
    }

    const userCredentialsToRevoke =
      authConfig.clearUserCredentials && existing.authType === "OAUTH_USER"
        ? await this.repo.listUserEncryptedCredentials({
            organizationId: params.organizationId,
            serverId: existing.id,
          })
        : [];

    let updated: GatewayMcpServerRecord;
    try {
      updated = await this.repo.update({
        organizationId: params.organizationId,
        id: params.id,
        name: normalizedName,
        url: normalizedUrl,
        authType: authConfig.authType,
        authHeaderName: authConfig.authHeaderName,
        authHeaderPrefix: authConfig.authHeaderPrefix,
        oauthConfig: authConfig.oauthConfig,
        encryptedCredential: authConfig.encryptedCredential,
        disabledCapabilities,
        clearUserCredentials: authConfig.clearUserCredentials,
        userId: params.session.user.id,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new LangfuseConflictError(DUPLICATE_NAME_MESSAGE);
      }
      throw error;
    }

    await invalidateGatewayMcpServerCache(params.organizationId, [
      existing.name,
      updated.name,
    ]);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayMcpServer",
      resourceId: updated.id,
      action: "update",
      before: toAuditPayload(existing),
      after: toAuditPayload(updated),
    });

    if (userCredentialsToRevoke.length > 0) {
      this.oauthService.scheduleRemovedOAuthRevocation({
        oauthConfig: existing.oauthConfig,
        encryptedCredential: existing.encryptedCredential,
        userEncryptedCredentials: userCredentialsToRevoke,
      });
    }

    return toRow(updated);
  }

  async delete(params: {
    organizationId: string;
    id: string;
    session: OrgAuthedContext["session"];
  }): Promise<{ id: string }> {
    const existing = await this.repo.findByIdWithCredentials({
      organizationId: params.organizationId,
      id: params.id,
    });
    if (!existing) {
      throw new LangfuseNotFoundError("MCP server not found");
    }

    const userCredentialsToRevoke =
      existing.authType === "OAUTH_USER"
        ? await this.repo.listUserEncryptedCredentials({
            organizationId: params.organizationId,
            serverId: existing.id,
          })
        : [];

    await this.repo.delete({
      organizationId: params.organizationId,
      id: params.id,
    });

    await invalidateGatewayMcpServerCache(params.organizationId, [
      existing.name,
    ]);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayMcpServer",
      resourceId: existing.id,
      action: "delete",
      before: toAuditPayload(existing),
    });

    if (
      existing.authType === "OAUTH_USER" &&
      userCredentialsToRevoke.length > 0
    ) {
      this.oauthService.scheduleRemovedOAuthRevocation({
        oauthConfig: existing.oauthConfig,
        encryptedCredential: existing.encryptedCredential,
        userEncryptedCredentials: userCredentialsToRevoke,
      });
    }

    return { id: existing.id };
  }

  private resolveAuthWriteConfig(params: {
    existing?: GatewayMcpServerWithCredentialsRecord;
    authType?: GatewayMcpAuthType;
    authHeaderName?: string | null;
    authHeaderPrefix?: string | null;
    authHeaderValue?: string;
    oauthRegistrationMode?: GatewayMcpOAuthRegistrationMode;
    oauthClientId?: string | null;
    oauthClientSecret?: string;
    oauthScopes?: string | null;
    oauthTokenUrl?: string | null;
    isUrlOriginChanged: boolean;
  }): ResolvedAuthWriteConfig {
    const existing = params.existing;
    const nextAuthType = params.authType ?? existing?.authType ?? "NONE";
    const isAuthTypeChanged = existing
      ? nextAuthType !== existing.authType
      : true;
    const wasUserScoped = existing
      ? isUserScopedAuthType(existing.authType)
      : false;

    if (nextAuthType === "NONE") {
      if (params.authHeaderValue !== undefined) {
        throw new InvalidRequestError(
          "Public MCP servers cannot store an API key",
        );
      }
      return {
        authType: "NONE",
        authHeaderName: null,
        authHeaderPrefix: null,
        oauthConfig: null,
        encryptedCredential: null,
        clearUserCredentials: wasUserScoped,
        authChanged:
          isAuthTypeChanged ||
          existing?.authHeaderName !== null ||
          existing?.authHeaderPrefix !== null ||
          existing?.oauthConfig !== null ||
          Boolean(existing?.hasSharedCredential),
      };
    }

    if (nextAuthType === "OAUTH_USER") {
      if (params.authHeaderValue !== undefined) {
        throw new InvalidRequestError(
          "OAuth MCP servers do not store a static API key",
        );
      }
      const wasOAuth = existing?.authType === "OAUTH_USER";
      const existingOAuth = wasOAuth ? (existing?.oauthConfig ?? null) : null;
      const nextMode =
        params.oauthRegistrationMode ??
        existingOAuth?.registrationMode ??
        "automatic";
      const nextScopes =
        params.oauthScopes !== undefined
          ? validateOAuthScopes(params.oauthScopes)
          : (existingOAuth?.scopes ?? null);
      const isModeChanged =
        !wasOAuth || existingOAuth?.registrationMode !== nextMode;

      const isStatic = nextMode === "static";
      const nextClientId = isStatic
        ? validateOAuthClientId(
            params.oauthClientId !== undefined
              ? params.oauthClientId
              : existingOAuth?.clientId,
          )
        : null;
      const isClientIdChanged =
        isStatic && (!wasOAuth || existingOAuth?.clientId !== nextClientId);
      const providedSecret =
        isStatic && params.oauthClientSecret?.trim()
          ? validateOAuthClientSecret(params.oauthClientSecret)
          : undefined;
      const mustResetTokens =
        isAuthTypeChanged ||
        isModeChanged ||
        isClientIdChanged ||
        params.isUrlOriginChanged;

      const baseResult = {
        authType: "OAUTH_USER" as const,
        authHeaderName: null,
        authHeaderPrefix: null,
        clearUserCredentials:
          wasUserScoped &&
          (existing?.authType !== "OAUTH_USER" || mustResetTokens),
        authChanged:
          isAuthTypeChanged ||
          isModeChanged ||
          isClientIdChanged ||
          providedSecret !== undefined ||
          nextScopes !== (existingOAuth?.scopes ?? null) ||
          params.isUrlOriginChanged,
      };

      if (mustResetTokens) {
        return {
          ...baseResult,
          oauthConfig: {
            ...defaultStoredOAuthConfig(nextMode),
            ...(isStatic
              ? {
                  clientId: nextClientId,
                  hasClientSecret: Boolean(providedSecret),
                }
              : {}),
            scopes: nextScopes,
          },
          encryptedCredential:
            isStatic && providedSecret
              ? encryptOAuthClientSecret(providedSecret)
              : null,
        };
      }

      if (providedSecret !== undefined) {
        return {
          ...baseResult,
          oauthConfig: {
            ...(existingOAuth ?? defaultStoredOAuthConfig("static")),
            registrationMode: "static",
            clientId: nextClientId,
            hasClientSecret: true,
            scopes: nextScopes,
          },
          encryptedCredential: encryptOAuthClientSecret(providedSecret),
        };
      }

      // Neither resetting tokens nor rotating clientSecret: leave encryptedCredential
      // untouched and only write oauthConfig when scopes/mode/clientId changed.
      return {
        ...baseResult,
        ...(baseResult.authChanged
          ? {
              oauthConfig: {
                ...(existingOAuth ?? defaultStoredOAuthConfig(nextMode)),
                registrationMode: nextMode,
                ...(isStatic ? { clientId: nextClientId } : {}),
                scopes: nextScopes,
              },
            }
          : {}),
      };
    }

    if (nextAuthType === "OAUTH_CLIENT_CREDENTIALS") {
      if (params.authHeaderValue !== undefined) {
        throw new InvalidRequestError(
          "OAuth MCP servers do not store a static API key",
        );
      }
      const wasM2m = existing?.authType === "OAUTH_CLIENT_CREDENTIALS";
      const existingOAuth = wasM2m ? (existing?.oauthConfig ?? null) : null;
      const nextClientId = validateOAuthClientId(
        params.oauthClientId !== undefined
          ? params.oauthClientId
          : existingOAuth?.clientId,
      );
      const nextScopes =
        params.oauthScopes !== undefined
          ? validateOAuthScopes(params.oauthScopes)
          : (existingOAuth?.scopes ?? null);
      const nextTokenUrlOverride =
        params.oauthTokenUrl !== undefined
          ? params.oauthTokenUrl
          : (existingOAuth?.tokenUrlOverride ?? null);
      const providedSecret = params.oauthClientSecret?.trim()
        ? validateOAuthClientSecret(params.oauthClientSecret)
        : undefined;
      const needsSecret =
        !wasM2m || !existing?.encryptedCredential || params.isUrlOriginChanged;
      if (needsSecret && !providedSecret) {
        throw new InvalidRequestError(
          params.isUrlOriginChanged
            ? "A new OAuth client secret is required when changing the server URL origin"
            : "Enter an OAuth client secret for shared OAuth authentication",
        );
      }
      const isTokenUrlChanged =
        nextTokenUrlOverride !== (existingOAuth?.tokenUrlOverride ?? null);
      const isClientIdChanged =
        !wasM2m || existingOAuth?.clientId !== nextClientId;
      const mustResetDiscovery =
        isAuthTypeChanged ||
        isClientIdChanged ||
        isTokenUrlChanged ||
        params.isUrlOriginChanged;
      const authChanged =
        mustResetDiscovery ||
        providedSecret !== undefined ||
        nextScopes !== (existingOAuth?.scopes ?? null);

      return {
        authType: "OAUTH_CLIENT_CREDENTIALS",
        authHeaderName: null,
        authHeaderPrefix: null,
        clearUserCredentials: wasUserScoped,
        authChanged,
        ...(authChanged
          ? {
              oauthConfig: {
                ...(mustResetDiscovery
                  ? defaultStoredOAuthConfig("static")
                  : (existingOAuth ?? defaultStoredOAuthConfig("static"))),
                registrationMode: "static",
                resolvedRegistrationType: "static",
                clientId: nextClientId,
                hasClientSecret: true,
                scopes: nextScopes,
                tokenUrlOverride: nextTokenUrlOverride,
              },
            }
          : {}),
        ...(providedSecret !== undefined
          ? { encryptedCredential: encryptOAuthClientSecret(providedSecret) }
          : {}),
      };
    }

    const nextHeaderName = validateAuthHeaderName(
      params.authHeaderName !== undefined
        ? params.authHeaderName
        : existing?.authHeaderName,
    );
    const nextHeaderPrefix = validateAuthHeaderPrefix(
      params.authHeaderPrefix !== undefined
        ? params.authHeaderPrefix
        : existing?.authHeaderPrefix,
    );
    const headersChanged =
      isAuthTypeChanged ||
      nextHeaderName !== existing?.authHeaderName ||
      nextHeaderPrefix !== existing?.authHeaderPrefix;

    if (nextAuthType === "API_KEY_SHARED") {
      const encryptedCredential = this.resolveSharedCredentialWrite({
        existing,
        authHeaderValue: params.authHeaderValue,
        isUrlOriginChanged: params.isUrlOriginChanged,
      });
      return {
        authType: "API_KEY_SHARED",
        authHeaderName: nextHeaderName,
        authHeaderPrefix: nextHeaderPrefix,
        oauthConfig: null,
        encryptedCredential,
        clearUserCredentials: wasUserScoped,
        authChanged: headersChanged || encryptedCredential !== undefined,
      };
    }

    if (nextAuthType === "API_KEY_USER") {
      if (params.authHeaderValue !== undefined) {
        throw new InvalidRequestError(
          "Per-user MCP servers do not store a shared API key",
        );
      }
      const clearUserCredentials =
        wasUserScoped &&
        (existing?.authType !== "API_KEY_USER" || params.isUrlOriginChanged);
      return {
        authType: "API_KEY_USER",
        authHeaderName: nextHeaderName,
        authHeaderPrefix: nextHeaderPrefix,
        oauthConfig: null,
        encryptedCredential: null,
        clearUserCredentials,
        authChanged: headersChanged || clearUserCredentials,
      };
    }

    const exhaustive: never = nextAuthType;
    throw new InvalidRequestError(`Unsupported auth type: ${exhaustive}`);
  }

  private resolveSharedCredentialWrite(params: {
    existing?: GatewayMcpServerWithCredentialsRecord;
    authHeaderValue?: string;
    isUrlOriginChanged: boolean;
  }): string | undefined {
    if (params.authHeaderValue !== undefined) {
      return this.credentialService.encryptCredential(params.authHeaderValue);
    }
    if (
      !params.existing ||
      params.existing.authType !== "API_KEY_SHARED" ||
      !params.existing.encryptedCredential
    ) {
      throw new InvalidRequestError(
        "Enter an API key for shared authentication",
      );
    }
    if (params.isUrlOriginChanged) {
      throw new InvalidRequestError(
        "A new API key is required when changing the server URL origin",
      );
    }
    return undefined;
  }
}

function validateServerName(rawName: string): string {
  const trimmed = rawName.trim();
  const error = getGatewayMcpServerNameError(trimmed);
  if (error) {
    throw new InvalidRequestError(error);
  }
  return trimmed;
}

function validateAuthHeaderName(rawName: string | null | undefined): string {
  const parsed = GatewayMcpAuthHeaderNameSchema.safeParse(rawName ?? "");
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Invalid header name.",
    );
  }
  return parsed.data;
}

function validateAuthHeaderPrefix(
  rawPrefix: string | null | undefined,
): string | null {
  const parsed = GatewayMcpAuthHeaderPrefixSchema.safeParse(rawPrefix ?? "");
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Invalid header prefix.",
    );
  }
  return parsed.data || null;
}

async function validateMcpServerUrl(rawUrl: string): Promise<string> {
  const parsed = GatewayMcpServerUrlSchema.safeParse(rawUrl);
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "MCP server URL must be a valid URL",
    );
  }

  try {
    await validateLlmConnectionBaseURL(parsed.data);
  } catch (error) {
    throw new InvalidRequestError(
      `Invalid MCP server URL: ${error instanceof Error ? error.message : "Unknown error"}`,
    );
  }

  return parsed.data;
}

function dedupeCapabilities(
  capabilities: readonly GatewayMcpCapability[],
): GatewayMcpCapability[] {
  return [...new Set(capabilities)];
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

function toRow(record: GatewayMcpServerRecord): GatewayMcpServerRow {
  return {
    id: record.id,
    name: record.name,
    url: record.url,
    authType: record.authType,
    authHeaderName: record.authHeaderName,
    authHeaderPrefix: record.authHeaderPrefix,
    oauthConfig: GatewayMcpOAuthService.toPublicOAuthConfig(record.oauthConfig),
    hasSharedCredential: record.hasSharedCredential,
    hasUserCredential: record.hasUserCredential,
    userCredentialDisplayKey: record.userCredentialDisplayKey,
    userCredentialExpiresAt: record.userCredentialExpiresAt,
    disabledCapabilities: record.disabledCapabilities,
    createdBy: record.createdBy,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function toAuditPayload(record: GatewayMcpServerRecord) {
  return {
    id: record.id,
    name: record.name,
    url: record.url,
    authType: record.authType,
    authHeaderName: record.authHeaderName,
    authHeaderPrefix: record.authHeaderPrefix,
    oauthRegistrationMode: record.oauthConfig?.registrationMode ?? null,
    oauthHasClientSecret: record.oauthConfig?.hasClientSecret ?? false,
    hasSharedCredential: record.hasSharedCredential,
    disabledCapabilities: record.disabledCapabilities,
  };
}

function isUserScopedAuthType(authType: GatewayMcpAuthType): boolean {
  return authType === "API_KEY_USER" || authType === "OAUTH_USER";
}

function validateOAuthClientId(rawValue: string | null | undefined): string {
  const parsed = GatewayMcpOAuthClientIdSchema.safeParse(rawValue ?? "");
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Enter an OAuth client ID.",
    );
  }
  return parsed.data;
}

function validateOAuthClientSecret(rawValue: string): string {
  const parsed = GatewayMcpOAuthClientSecretSchema.safeParse(rawValue);
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Invalid OAuth client secret.",
    );
  }
  return parsed.data;
}

async function validateOptionalOAuthTokenUrl(
  rawUrl: string | null | undefined,
): Promise<string | null> {
  if (rawUrl === undefined || rawUrl === null) return null;
  const parsed = GatewayMcpOAuthTokenUrlSchema.safeParse(rawUrl);
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Invalid OAuth token URL.",
    );
  }
  if (parsed.data.length === 0) return null;
  try {
    await validateLlmConnectionBaseURL(parsed.data);
  } catch (error) {
    throw new InvalidRequestError(
      `Invalid OAuth token URL: ${error instanceof Error ? error.message : "Unknown error"}`,
    );
  }
  return parsed.data;
}

function validateOAuthScopes(
  rawValue: string | null | undefined,
): string | null {
  if (rawValue === undefined || rawValue === null) return null;
  const parsed = GatewayMcpOAuthScopesSchema.safeParse(rawValue);
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Invalid OAuth scopes.",
    );
  }
  return parsed.data.length > 0 ? parsed.data : null;
}
