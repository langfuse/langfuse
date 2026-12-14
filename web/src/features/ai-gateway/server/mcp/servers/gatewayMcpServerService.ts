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
import { getGatewayMcpAuthHeaderNameError } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/getGatewayMcpAuthHeaderNameError";
import { getGatewayMcpAuthHeaderPrefixError } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/getGatewayMcpAuthHeaderPrefixError";
import { getGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getGatewayBaseUrl";
import { getGatewayMcpServerNameError } from "@/src/features/ai-gateway/fns/getGatewayMcpServerNameError";
import { GatewayConfigService } from "@/src/features/ai-gateway/server/config/gatewayConfigService";
import {
  type EncryptedMcpAuthHeaders,
  invalidateGatewayMcpServerCache,
  invalidateGatewayMcpUserCredentialCache,
} from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type {
  GatewayMcpAuthType,
  GatewayMcpCapability,
  GatewayMcpServerRow,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import { getProductBaseUrl } from "@/src/utils/base-url";
import { GatewayMcpCredentialService } from "./gatewayMcpCredentialService";
import {
  type GatewayMcpServerRecord,
  GatewayMcpServerRepository,
  type GatewayMcpServerWithCredentialsRecord,
} from "./gatewayMcpServerRepository";
import { invalidateGatewayMcpToolsCache } from "./gatewayMcpToolCatalogService";

const DUPLICATE_NAME_MESSAGE = GATEWAY_MCP_SERVER_NAME_ERRORS.duplicate;

type GatewayMcpTimeSeriesSelection =
  | { type: "ids"; ids: string[] }
  | { type: "matching"; searchQuery?: string };

type ResolvedAuthWriteConfig = {
  authType: GatewayMcpAuthType;
  authHeaderName: string | null;
  authHeaderPrefix: string | null;
  encryptedAuthHeaders: EncryptedMcpAuthHeaders | null | undefined;
  clearUserCredentials: boolean;
  authChanged: boolean;
};

export class GatewayMcpServerService {
  private readonly repo: GatewayMcpServerRepository;
  private readonly configService: GatewayConfigService;
  private readonly credentialService: GatewayMcpCredentialService;

  constructor(prisma: PrismaClient) {
    this.repo = new GatewayMcpServerRepository(prisma);
    this.configService = new GatewayConfigService(prisma);
    this.credentialService = new GatewayMcpCredentialService(prisma);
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
  }> {
    const [{ servers, totalCount }, organizationCount] = await Promise.all([
      this.repo.list(params),
      params.searchQuery
        ? this.repo.countByOrganization(params.organizationId)
        : Promise.resolve(null),
    ]);
    const userAuthServerIds = servers
      .filter((server) => server.authType === "API_KEY_USER")
      .map((server) => server.id);
    const configuredServerIds = params.userId
      ? await this.repo.listUserCredentialServerIds({
          organizationId: params.organizationId,
          userId: params.userId,
          serverIds: userAuthServerIds,
        })
      : new Set<string>();

    return {
      servers: servers.map((server) =>
        toRow(server, configuredServerIds.has(server.id)),
      ),
      totalCount,
      organizationCount: organizationCount ?? totalCount,
      gatewayBaseUrl: this.getGatewayBaseUrl(),
    };
  }

  async getById(params: {
    organizationId: string;
    id: string;
    userId?: string;
  }): Promise<{
    server: GatewayMcpServerRow;
    gatewayBaseUrl: string;
  }> {
    const existing = await this.repo.findById({
      organizationId: params.organizationId,
      id: params.id,
    });
    if (!existing) {
      throw new LangfuseNotFoundError("MCP server not found");
    }
    const configuredServerIds =
      existing.authType === "API_KEY_USER" && params.userId
        ? await this.repo.listUserCredentialServerIds({
            organizationId: params.organizationId,
            userId: params.userId,
            serverIds: [existing.id],
          })
        : new Set<string>();
    return {
      server: toRow(existing, configuredServerIds.has(existing.id)),
      gatewayBaseUrl: this.getGatewayBaseUrl(),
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
    disabledCapabilities?: GatewayMcpCapability[];
    session: OrgAuthedContext["session"];
  }): Promise<GatewayMcpServerRow> {
    const normalizedName = validateServerName(params.name);
    const normalizedUrl = await validateMcpServerUrl(params.url);
    const disabledCapabilities = dedupeCapabilities(
      params.disabledCapabilities ?? [],
    );
    const authConfig = this.resolveCreateAuthConfig({
      authType: params.authType ?? "NONE",
      authHeaderName: params.authHeaderName,
      authHeaderPrefix: params.authHeaderPrefix,
      authHeaderValue: params.authHeaderValue,
    });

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
        encryptedAuthHeaders: authConfig.encryptedAuthHeaders,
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

    return toRow(created, false);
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
    const disabledCapabilities =
      params.disabledCapabilities !== undefined
        ? dedupeCapabilities(params.disabledCapabilities)
        : undefined;
    const isUrlOriginChanged =
      normalizedUrl !== undefined &&
      new URL(normalizedUrl).origin !== new URL(existing.url).origin;

    const authConfig = this.resolveUpdateAuthConfig({
      existing,
      authType: params.authType,
      authHeaderName: params.authHeaderName,
      authHeaderPrefix: params.authHeaderPrefix,
      authHeaderValue: params.authHeaderValue,
      isUrlOriginChanged,
    });

    let updated: GatewayMcpServerRecord;
    let clearedUserIds: string[];
    try {
      const result = await this.repo.update({
        organizationId: params.organizationId,
        id: params.id,
        name: normalizedName,
        url: normalizedUrl,
        authType: authConfig.authType,
        authHeaderName: authConfig.authHeaderName,
        authHeaderPrefix: authConfig.authHeaderPrefix,
        encryptedAuthHeaders: authConfig.encryptedAuthHeaders,
        disabledCapabilities,
        clearUserCredentials: authConfig.clearUserCredentials,
      });
      updated = result.server;
      clearedUserIds = result.clearedUserIds;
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
    if (clearedUserIds.length > 0) {
      await invalidateGatewayMcpUserCredentialCache(
        params.organizationId,
        updated.id,
        clearedUserIds,
      );
    }
    if (existing.url !== updated.url || authConfig.authChanged) {
      await invalidateGatewayMcpToolsCache(params.organizationId, updated.id);
      await Promise.all(
        clearedUserIds.map((userId) =>
          invalidateGatewayMcpToolsCache(params.organizationId, updated.id, {
            userId,
          }),
        ),
      );
    }
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayMcpServer",
      resourceId: updated.id,
      action: "update",
      before: toAuditPayload(existing),
      after: toAuditPayload(updated),
    });

    const hasUserCredential =
      updated.authType === "API_KEY_USER" && !authConfig.clearUserCredentials
        ? (
            await this.repo.listUserCredentialServerIds({
              organizationId: params.organizationId,
              userId: params.session.user.id,
              serverIds: [updated.id],
            })
          ).has(updated.id)
        : false;

    return toRow(updated, hasUserCredential);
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

    const { clearedUserIds } = await this.repo.delete({
      organizationId: params.organizationId,
      id: params.id,
    });

    await invalidateGatewayMcpServerCache(params.organizationId, [
      existing.name,
    ]);
    if (clearedUserIds.length > 0) {
      await invalidateGatewayMcpUserCredentialCache(
        params.organizationId,
        existing.id,
        clearedUserIds,
      );
    }
    await invalidateGatewayMcpToolsCache(params.organizationId, existing.id);
    await Promise.all(
      clearedUserIds.map((userId) =>
        invalidateGatewayMcpToolsCache(params.organizationId, existing.id, {
          userId,
        }),
      ),
    );
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayMcpServer",
      resourceId: existing.id,
      action: "delete",
      before: toAuditPayload(existing),
    });

    return { id: existing.id };
  }

  private resolveCreateAuthConfig(params: {
    authType: GatewayMcpAuthType;
    authHeaderName?: string | null;
    authHeaderPrefix?: string | null;
    authHeaderValue?: string;
  }): {
    authType: GatewayMcpAuthType;
    authHeaderName: string | null;
    authHeaderPrefix: string | null;
    encryptedAuthHeaders: EncryptedMcpAuthHeaders | null;
  } {
    switch (params.authType) {
      case "NONE": {
        if (params.authHeaderValue !== undefined) {
          throw new InvalidRequestError(
            "Public MCP servers cannot store an API key",
          );
        }
        return {
          authType: "NONE",
          authHeaderName: null,
          authHeaderPrefix: null,
          encryptedAuthHeaders: null,
        };
      }
      case "API_KEY_SHARED": {
        const headerName = validateAuthHeaderName(params.authHeaderName);
        const headerPrefix = validateAuthHeaderPrefix(params.authHeaderPrefix);
        if (!params.authHeaderValue?.trim()) {
          throw new InvalidRequestError(
            "Enter an API key for shared authentication",
          );
        }
        return {
          authType: "API_KEY_SHARED",
          authHeaderName: headerName,
          authHeaderPrefix: headerPrefix,
          encryptedAuthHeaders: this.credentialService.encryptHeaderValue({
            headerName,
            secretValue: params.authHeaderValue,
          }),
        };
      }
      case "API_KEY_USER": {
        if (params.authHeaderValue !== undefined) {
          throw new InvalidRequestError(
            "Per-user MCP servers do not store a shared API key",
          );
        }
        const headerName = validateAuthHeaderName(params.authHeaderName);
        const headerPrefix = validateAuthHeaderPrefix(params.authHeaderPrefix);
        return {
          authType: "API_KEY_USER",
          authHeaderName: headerName,
          authHeaderPrefix: headerPrefix,
          encryptedAuthHeaders: null,
        };
      }
      default: {
        const exhaustive: never = params.authType;
        throw new InvalidRequestError(`Unsupported auth type: ${exhaustive}`);
      }
    }
  }

  private resolveUpdateAuthConfig(params: {
    existing: GatewayMcpServerWithCredentialsRecord;
    authType?: GatewayMcpAuthType;
    authHeaderName?: string | null;
    authHeaderPrefix?: string | null;
    authHeaderValue?: string;
    isUrlOriginChanged: boolean;
  }): ResolvedAuthWriteConfig {
    const nextAuthType = params.authType ?? params.existing.authType;
    const isAuthTypeChanged = nextAuthType !== params.existing.authType;

    switch (nextAuthType) {
      case "NONE": {
        if (params.authHeaderValue !== undefined) {
          throw new InvalidRequestError(
            "Public MCP servers cannot store an API key",
          );
        }
        return {
          authType: "NONE",
          authHeaderName: null,
          authHeaderPrefix: null,
          encryptedAuthHeaders: null,
          clearUserCredentials: params.existing.authType === "API_KEY_USER",
          authChanged:
            isAuthTypeChanged ||
            params.existing.authHeaderName !== null ||
            params.existing.authHeaderPrefix !== null ||
            params.existing.hasSharedCredential,
        };
      }
      case "API_KEY_SHARED": {
        const nextHeaderName = validateAuthHeaderName(
          params.authHeaderName !== undefined
            ? params.authHeaderName
            : params.existing.authHeaderName,
        );
        const nextHeaderPrefix = validateAuthHeaderPrefix(
          params.authHeaderPrefix !== undefined
            ? params.authHeaderPrefix
            : params.existing.authHeaderPrefix,
        );

        let encryptedAuthHeaders: EncryptedMcpAuthHeaders | undefined;
        if (params.authHeaderValue !== undefined) {
          encryptedAuthHeaders = this.credentialService.encryptHeaderValue({
            headerName: nextHeaderName,
            secretValue: params.authHeaderValue,
          });
        } else {
          if (
            params.existing.authType !== "API_KEY_SHARED" ||
            !params.existing.encryptedAuthHeaders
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
          if (nextHeaderName !== params.existing.authHeaderName) {
            const rekeyed = this.credentialService.rekeyEncryptedHeader({
              encryptedHeaders: params.existing.encryptedAuthHeaders,
              currentHeaderName: params.existing.authHeaderName,
              nextHeaderName,
            });
            if (!rekeyed) {
              throw new InvalidRequestError(
                "Re-enter the API key to change the header name",
              );
            }
            encryptedAuthHeaders = rekeyed;
          }
        }

        return {
          authType: "API_KEY_SHARED",
          authHeaderName: nextHeaderName,
          authHeaderPrefix: nextHeaderPrefix,
          encryptedAuthHeaders,
          clearUserCredentials: params.existing.authType === "API_KEY_USER",
          authChanged:
            isAuthTypeChanged ||
            nextHeaderName !== params.existing.authHeaderName ||
            nextHeaderPrefix !== params.existing.authHeaderPrefix ||
            encryptedAuthHeaders !== undefined,
        };
      }
      case "API_KEY_USER": {
        if (params.authHeaderValue !== undefined) {
          throw new InvalidRequestError(
            "Per-user MCP servers do not store a shared API key",
          );
        }
        const nextHeaderName = validateAuthHeaderName(
          params.authHeaderName !== undefined
            ? params.authHeaderName
            : params.existing.authHeaderName,
        );
        const nextHeaderPrefix = validateAuthHeaderPrefix(
          params.authHeaderPrefix !== undefined
            ? params.authHeaderPrefix
            : params.existing.authHeaderPrefix,
        );
        const clearUserCredentials =
          params.existing.authType === "API_KEY_USER" &&
          params.isUrlOriginChanged;

        return {
          authType: "API_KEY_USER",
          authHeaderName: nextHeaderName,
          authHeaderPrefix: nextHeaderPrefix,
          encryptedAuthHeaders: null,
          clearUserCredentials,
          authChanged:
            isAuthTypeChanged ||
            nextHeaderName !== params.existing.authHeaderName ||
            nextHeaderPrefix !== params.existing.authHeaderPrefix ||
            clearUserCredentials,
        };
      }
      default: {
        const exhaustive: never = nextAuthType;
        throw new InvalidRequestError(`Unsupported auth type: ${exhaustive}`);
      }
    }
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
  const trimmed = rawName?.trim() ?? "";
  const error = getGatewayMcpAuthHeaderNameError(trimmed);
  if (error) {
    throw new InvalidRequestError(error);
  }
  return trimmed;
}

function validateAuthHeaderPrefix(
  rawPrefix: string | null | undefined,
): string | null {
  const trimmed = rawPrefix?.trim() ?? "";
  if (!trimmed) return null;
  const error = getGatewayMcpAuthHeaderPrefixError(trimmed);
  if (error) {
    throw new InvalidRequestError(error);
  }
  return trimmed;
}

async function validateMcpServerUrl(rawUrl: string): Promise<string> {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new InvalidRequestError("MCP server URL must be a valid URL");
  }

  if (parsed.username || parsed.password) {
    throw new InvalidRequestError(
      "MCP server URL must not include embedded credentials",
    );
  }
  if (parsed.hash || trimmed.includes("#")) {
    throw new InvalidRequestError("MCP server URL must not include a fragment");
  }

  try {
    await validateLlmConnectionBaseURL(trimmed);
  } catch (error) {
    throw new InvalidRequestError(
      `Invalid MCP server URL: ${error instanceof Error ? error.message : "Unknown error"}`,
    );
  }

  return trimmed;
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

function toRow(
  record: GatewayMcpServerRecord,
  hasUserCredential: boolean,
): GatewayMcpServerRow {
  return {
    id: record.id,
    name: record.name,
    url: record.url,
    authType: record.authType,
    authHeaderName: record.authHeaderName,
    authHeaderPrefix: record.authHeaderPrefix,
    hasSharedCredential: record.hasSharedCredential,
    hasUserCredential,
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
    hasSharedCredential: record.hasSharedCredential,
    disabledCapabilities: record.disabledCapabilities,
  };
}
