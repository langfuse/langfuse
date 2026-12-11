import {
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { Prisma, type PrismaClient } from "@langfuse/shared/src/db";
import { validateLlmConnectionBaseURL } from "@langfuse/shared/src/server";

import {
  GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION,
  GATEWAY_MCP_SERVER_NAME_ERRORS,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { getGatewayMcpServerNameError } from "@/src/features/ai-gateway/fns/getGatewayMcpServerNameError";
import { invalidateGatewayMcpServerCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type {
  GatewayMcpCapability,
  GatewayMcpServerRow,
  GatewayMcpServerStatus,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import {
  type GatewayMcpServerRecord,
  GatewayMcpServerRepository,
} from "./gatewayMcpServerRepository";
import { invalidateGatewayMcpToolsCache } from "./gatewayMcpToolCatalogService";

const DUPLICATE_NAME_MESSAGE = GATEWAY_MCP_SERVER_NAME_ERRORS.duplicate;

export class GatewayMcpServerService {
  private readonly repo: GatewayMcpServerRepository;

  constructor(prisma: PrismaClient) {
    this.repo = new GatewayMcpServerRepository(prisma);
  }

  async list(params: {
    organizationId: string;
    searchQuery?: string;
    page: number;
    limit: number;
  }): Promise<{ servers: GatewayMcpServerRow[]; totalCount: number }> {
    const { servers, totalCount } = await this.repo.list(params);
    return {
      servers: servers.map(toRow),
      totalCount,
    };
  }

  async create(params: {
    organizationId: string;
    name: string;
    url: string;
    status?: GatewayMcpServerStatus;
    disabledCapabilities?: GatewayMcpCapability[];
    session: OrgAuthedContext["session"];
  }): Promise<GatewayMcpServerRow> {
    const normalizedName = validateServerName(params.name);
    const normalizedUrl = await validateMcpServerUrl(params.url);
    const disabledCapabilities = dedupeCapabilities(
      params.disabledCapabilities ?? [],
    );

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
        status: params.status ?? "ENABLED",
        authType: "NONE",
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
    status?: GatewayMcpServerStatus;
    disabledCapabilities?: GatewayMcpCapability[];
    session: OrgAuthedContext["session"];
  }): Promise<GatewayMcpServerRow> {
    const existing = await this.repo.findById({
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

    let updated: GatewayMcpServerRecord;
    try {
      updated = await this.repo.update({
        organizationId: params.organizationId,
        id: params.id,
        name: normalizedName,
        url: normalizedUrl,
        status: params.status,
        disabledCapabilities,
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
    if (existing.url !== updated.url) {
      await invalidateGatewayMcpToolsCache(params.organizationId, updated.id);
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

    await this.repo.delete({
      organizationId: params.organizationId,
      id: params.id,
    });

    await invalidateGatewayMcpServerCache(params.organizationId, [
      existing.name,
    ]);
    await invalidateGatewayMcpToolsCache(params.organizationId, existing.id);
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
}

function validateServerName(rawName: string): string {
  const trimmed = rawName.trim();
  const error = getGatewayMcpServerNameError(trimmed);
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

function toRow(record: GatewayMcpServerRecord): GatewayMcpServerRow {
  return {
    id: record.id,
    name: record.name,
    url: record.url,
    status: record.status,
    authType: record.authType,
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
    status: record.status,
    authType: record.authType,
    disabledCapabilities: record.disabledCapabilities,
  };
}
