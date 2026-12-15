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
} from "@langfuse/shared/src/server";

import { env } from "@/src/env.mjs";
import {
  GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION,
  GATEWAY_MCP_SERVER_NAME_ERRORS,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { getGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getGatewayBaseUrl";
import { GatewayConfigService } from "@/src/features/ai-gateway/server/config/gatewayConfigService";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
import { invalidateGatewayMcpServerCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type {
  GatewayMcpCapability,
  GatewayMcpServerAuthInput,
  GatewayMcpServerRow,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import { getProductBaseUrl } from "@/src/utils/base-url";
import { GatewayMcpCredentialService } from "./gatewayMcpCredentialService";
import {
  resolveAuthWriteConfig,
  validateMcpServerUrl,
  validateRequiredOAuthTokenUrl,
  validateServerName,
} from "./gatewayMcpServerAuthConfig";
import {
  type GatewayMcpServerRecord,
  GatewayMcpServerRepository,
} from "./gatewayMcpServerRepository";

const DUPLICATE_NAME_MESSAGE = GATEWAY_MCP_SERVER_NAME_ERRORS.duplicate;

type GatewayMcpTimeSeriesSelection =
  | { type: "ids"; ids: string[] }
  | { type: "matching"; searchQuery?: string };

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
    auth?: GatewayMcpServerAuthInput;
    disabledCapabilities?: GatewayMcpCapability[];
    session: OrgAuthedContext["session"];
  }): Promise<GatewayMcpServerRow> {
    const normalizedName = validateServerName(params.name);
    const normalizedUrl = await validateMcpServerUrl(params.url);
    const authInput = params.auth ?? { type: "NONE" };
    const normalizedTokenUrl =
      authInput.type === "OAUTH_CLIENT_CREDENTIALS"
        ? await validateRequiredOAuthTokenUrl(authInput.tokenUrl)
        : undefined;
    const disabledCapabilities = dedupeCapabilities(
      params.disabledCapabilities ?? [],
    );
    const authConfig = resolveAuthWriteConfig({
      auth: authInput,
      normalizedTokenUrl,
      encryptApiKey: (secretValue) =>
        this.credentialService.encryptCredential(secretValue),
    });

    if (
      authConfig.authType === "API_KEY_SHARED" &&
      authConfig.authHeaderName &&
      authInput.type === "API_KEY_SHARED" &&
      authInput.value !== undefined
    ) {
      await this.credentialService.verifyHeader({
        url: normalizedUrl,
        header: this.credentialService.buildHeader({
          headerName: authConfig.authHeaderName,
          headerPrefix: authConfig.authHeaderPrefix,
          secretValue: authInput.value,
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
    auth?: GatewayMcpServerAuthInput;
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

    if (params.auth && params.auth.type !== existing.authType) {
      throw new InvalidRequestError(
        "Authentication method cannot be changed after creation. Delete and recreate the server instead.",
      );
    }
    if (
      params.auth?.type === "OAUTH_CLIENT_CREDENTIALS" &&
      params.auth.tokenUrl !== undefined &&
      (params.auth.tokenUrl?.trim() || null) !==
        (existing.oauthConfig?.tokenUrlOverride ?? null)
    ) {
      throw new InvalidRequestError(
        "Token URL cannot be changed after creation. Delete and recreate the server instead.",
      );
    }

    const disabledCapabilities =
      params.disabledCapabilities !== undefined
        ? dedupeCapabilities(params.disabledCapabilities)
        : undefined;

    const authConfig = resolveAuthWriteConfig({
      existing,
      auth: params.auth,
      encryptApiKey: (secretValue) =>
        this.credentialService.encryptCredential(secretValue),
    });

    const newSharedApiKey =
      params.auth?.type === "API_KEY_SHARED" ? params.auth.value : undefined;
    if (
      authConfig.authType === "API_KEY_SHARED" &&
      authConfig.authHeaderName &&
      authConfig.authChanged
    ) {
      const headerToVerify =
        newSharedApiKey !== undefined
          ? this.credentialService.buildHeader({
              headerName: authConfig.authHeaderName,
              headerPrefix: authConfig.authHeaderPrefix,
              secretValue: newSharedApiKey,
            })
          : this.credentialService.decryptHeader({
              encryptedCredential: existing.encryptedCredential,
              headerName: authConfig.authHeaderName,
              headerPrefix: authConfig.authHeaderPrefix,
            });
      if (headerToVerify) {
        await this.credentialService.verifyHeader({
          url: existing.url,
          header: headerToVerify,
        });
      }
    }

    const result = await this.repo.update({
      organizationId: params.organizationId,
      id: params.id,
      expectedUpdatedAt: existing.updatedAt,
      authHeaderName: authConfig.authHeaderName,
      authHeaderPrefix: authConfig.authHeaderPrefix,
      oauthConfig: authConfig.oauthConfig,
      encryptedCredential: authConfig.encryptedCredential,
      disabledCapabilities,
      clearUserCredentials: authConfig.clearUserCredentials,
      userId: params.session.user.id,
    });
    if (!result) {
      throw new LangfuseConflictError(
        "This MCP server was updated concurrently. Reload and try again.",
      );
    }
    const updated = result.record;
    const userCredentialsToRevoke =
      existing.authType === "OAUTH_USER" ? result.removedUserCredentials : [];

    await invalidateGatewayMcpServerCache(params.organizationId, [
      existing.name,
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
    const existing = await this.repo.findById({
      organizationId: params.organizationId,
      id: params.id,
    });
    if (!existing) {
      throw new LangfuseNotFoundError("MCP server not found");
    }

    const { record: deleted, removedOAuth } = await this.repo.delete({
      organizationId: params.organizationId,
      id: params.id,
    });

    await invalidateGatewayMcpServerCache(params.organizationId, [
      deleted.name,
    ]);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayMcpServer",
      resourceId: deleted.id,
      action: "delete",
      before: toAuditPayload(deleted),
    });

    if (removedOAuth) {
      this.oauthService.scheduleRemovedOAuthRevocation(removedOAuth);
    }

    return { id: deleted.id };
  }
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
