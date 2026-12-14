import { InvalidRequestError, LangfuseNotFoundError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { decrypt, encrypt } from "@langfuse/shared/encryption";
import { logger } from "@langfuse/shared/src/server";

import { formatGatewayMcpAuthHeaderValue } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/formatGatewayMcpAuthHeaderValue";
import { formatGatewayMcpCredentialHint } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/formatGatewayMcpCredentialHint";
import { getGatewayMcpAuthHeaderValueError } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/getGatewayMcpAuthHeaderValueError";
import { invalidateGatewayMcpUserCredentialCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type { GatewayMcpUserCredentialRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import { GatewayMcpServerRepository } from "./gatewayMcpServerRepository";
import { invalidateGatewayMcpToolsCache } from "./gatewayMcpToolCatalogService";

export type DecryptedMcpAuthHeader = {
  name: string;
  value: string;
};

export class GatewayMcpCredentialService {
  private readonly repo: GatewayMcpServerRepository;

  constructor(prisma: PrismaClient) {
    this.repo = new GatewayMcpServerRepository(prisma);
  }

  encryptCredential(secretValue: string): string {
    return encrypt(validateSecretValue(secretValue));
  }

  decryptHeader(params: {
    encryptedCredential: string | null;
    headerName: string | null;
    headerPrefix: string | null;
  }): DecryptedMcpAuthHeader | null {
    if (!params.encryptedCredential || !params.headerName) return null;
    let rawSecret: string;
    try {
      rawSecret = decrypt(params.encryptedCredential);
    } catch (error) {
      logger.error("Failed to decrypt MCP credential", error);
      return null;
    }
    if (!rawSecret.trim()) return null;
    return {
      name: params.headerName,
      value: formatGatewayMcpAuthHeaderValue({
        prefix: params.headerPrefix,
        secretValue: rawSecret,
      }),
    };
  }

  async setUserCredential(params: {
    organizationId: string;
    serverId: string;
    apiKey: string;
    session: OrgAuthedContext["session"];
  }): Promise<{ serverId: string; hasUserCredential: true }> {
    const server = await this.repo.findById({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server) {
      throw new LangfuseNotFoundError("MCP server not found");
    }
    if (server.authType !== "API_KEY_USER" || !server.authHeaderName) {
      throw new InvalidRequestError(
        "This MCP server does not accept per-user API keys",
      );
    }

    const encryptedCredential = this.encryptCredential(params.apiKey);
    const displaySecretKey = formatGatewayMcpCredentialHint(params.apiKey);
    const userId = params.session.user.id;
    const saved = await this.repo.upsertUserCredential({
      organizationId: params.organizationId,
      serverId: server.id,
      userId,
      encryptedCredential,
      displaySecretKey,
    });

    await Promise.all([
      invalidateGatewayMcpUserCredentialCache(
        params.organizationId,
        server.id,
        new URL(server.url).origin,
        [userId],
      ),
      invalidateGatewayMcpToolsCache(params.organizationId, server.id, {
        userId,
      }),
    ]);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayMcpUserCredential",
      resourceId: saved.id,
      action: "upsert",
      after: {
        serverId: server.id,
        serverName: server.name,
        userId,
      },
    });

    return { serverId: server.id, hasUserCredential: true };
  }

  async deleteUserCredential(params: {
    organizationId: string;
    serverId: string;
    session: OrgAuthedContext["session"];
  }): Promise<{ serverId: string; hasUserCredential: false }> {
    const server = await this.repo.findById({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server) {
      throw new LangfuseNotFoundError("MCP server not found");
    }

    const userId = params.session.user.id;
    const deletedRows = await this.repo.deleteUserCredentials({
      organizationId: params.organizationId,
      serverId: server.id,
      userIds: [userId],
    });

    await Promise.all([
      invalidateGatewayMcpUserCredentialCache(
        params.organizationId,
        server.id,
        new URL(server.url).origin,
        [userId],
      ),
      invalidateGatewayMcpToolsCache(params.organizationId, server.id, {
        userId,
      }),
    ]);
    for (const deleted of deletedRows) {
      await auditLog({
        session: params.session,
        orgId: params.organizationId,
        resourceType: "gatewayMcpUserCredential",
        resourceId: deleted.id,
        action: "delete",
        before: {
          serverId: server.id,
          serverName: server.name,
          userId: deleted.userId,
        },
      });
    }

    return { serverId: server.id, hasUserCredential: false };
  }

  async listUserCredentials(params: {
    organizationId: string;
    serverId: string;
  }): Promise<{ credentials: GatewayMcpUserCredentialRow[] }> {
    const server = await this.repo.findById({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server) {
      throw new LangfuseNotFoundError("MCP server not found");
    }
    if (server.authType !== "API_KEY_USER") {
      return { credentials: [] };
    }
    const rows = await this.repo.listUserCredentials({
      organizationId: params.organizationId,
      serverId: server.id,
    });
    return {
      credentials: rows.map((row) => ({
        id: row.id,
        userId: row.userId,
        user: {
          id: row.user.id,
          name: row.user.name,
          email: row.user.email,
          image: row.user.image,
        },
        displaySecretKey: row.displaySecretKey,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
    };
  }

  async revokeUserCredentials(params: {
    organizationId: string;
    serverId: string;
    userIds: readonly string[];
    session: OrgAuthedContext["session"];
  }): Promise<{ revokedCount: number }> {
    const server = await this.repo.findById({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server) {
      throw new LangfuseNotFoundError("MCP server not found");
    }

    const uniqueUserIds = [...new Set(params.userIds)];
    const deletedRows = await this.repo.deleteUserCredentials({
      organizationId: params.organizationId,
      serverId: server.id,
      userIds: uniqueUserIds,
    });

    await Promise.all([
      invalidateGatewayMcpUserCredentialCache(
        params.organizationId,
        server.id,
        new URL(server.url).origin,
        uniqueUserIds,
      ),
      ...uniqueUserIds.map((userId) =>
        invalidateGatewayMcpToolsCache(params.organizationId, server.id, {
          userId,
        }),
      ),
    ]);

    for (const deleted of deletedRows) {
      await auditLog({
        session: params.session,
        orgId: params.organizationId,
        resourceType: "gatewayMcpUserCredential",
        resourceId: deleted.id,
        action: "revoke",
        before: {
          serverId: server.id,
          serverName: server.name,
          userId: deleted.userId,
        },
      });
    }

    return { revokedCount: deletedRows.length };
  }

  async getDecryptedUserHeader(params: {
    organizationId: string;
    serverId: string;
    userId: string;
    headerName: string | null;
    headerPrefix: string | null;
  }): Promise<DecryptedMcpAuthHeader | null> {
    const encryptedCredential = await this.repo.findUserEncryptedCredential({
      organizationId: params.organizationId,
      serverId: params.serverId,
      userId: params.userId,
    });
    return this.decryptHeader({
      encryptedCredential,
      headerName: params.headerName,
      headerPrefix: params.headerPrefix,
    });
  }
}

function validateSecretValue(rawValue: string): string {
  const trimmed = rawValue.trim();
  const error = getGatewayMcpAuthHeaderValueError(trimmed);
  if (error) {
    throw new InvalidRequestError(error);
  }
  return trimmed;
}
