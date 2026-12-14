import { InvalidRequestError, LangfuseNotFoundError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import {
  decryptSecretHeaders,
  encryptSecretHeaders,
  type RequestHeaders,
} from "@langfuse/shared/src/server";

import { formatGatewayMcpAuthHeaderValue } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/formatGatewayMcpAuthHeaderValue";
import { getGatewayMcpAuthHeaderValueError } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/getGatewayMcpAuthHeaderValueError";
import {
  EncryptedMcpAuthHeadersSchema,
  invalidateGatewayMcpUserCredentialCache,
  type EncryptedMcpAuthHeaders,
} from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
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

  encryptHeaderValue(params: {
    headerName: string;
    secretValue: string;
  }): EncryptedMcpAuthHeaders {
    const trimmedValue = validateSecretValue(params.secretValue);
    const encrypted = encryptSecretHeaders({
      [params.headerName]: { secret: true, value: trimmedValue },
    });
    return EncryptedMcpAuthHeadersSchema.parse(encrypted);
  }

  decryptHeader(params: {
    encryptedHeaders: unknown;
    headerName: string | null;
    headerPrefix: string | null;
  }): DecryptedMcpAuthHeader | null {
    if (!params.headerName) return null;
    const rawSecret = this.decryptRawSecret({
      encryptedHeaders: params.encryptedHeaders,
      headerName: params.headerName,
    });
    if (!rawSecret) return null;
    return {
      name: params.headerName,
      value: formatGatewayMcpAuthHeaderValue({
        prefix: params.headerPrefix,
        secretValue: rawSecret,
      }),
    };
  }

  rekeyEncryptedHeader(params: {
    encryptedHeaders: unknown;
    currentHeaderName: string | null;
    nextHeaderName: string;
  }): EncryptedMcpAuthHeaders | null {
    const rawSecret = this.decryptRawSecret({
      encryptedHeaders: params.encryptedHeaders,
      headerName: params.currentHeaderName,
    });
    if (!rawSecret) return null;
    return this.encryptHeaderValue({
      headerName: params.nextHeaderName,
      secretValue: rawSecret,
    });
  }

  parseStoredEncryptedHeaders(raw: unknown): EncryptedMcpAuthHeaders | null {
    const parsed = EncryptedMcpAuthHeadersSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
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

    const encryptedAuthHeaders = this.encryptHeaderValue({
      headerName: server.authHeaderName,
      secretValue: params.apiKey,
    });
    const userId = params.session.user.id;
    const saved = await this.repo.upsertUserCredential({
      organizationId: params.organizationId,
      serverId: server.id,
      userId,
      encryptedAuthHeaders,
    });

    await Promise.all([
      invalidateGatewayMcpUserCredentialCache(
        params.organizationId,
        server.id,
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
    const deleted = await this.repo.deleteUserCredential({
      organizationId: params.organizationId,
      serverId: server.id,
      userId,
    });

    await Promise.all([
      invalidateGatewayMcpUserCredentialCache(
        params.organizationId,
        server.id,
        [userId],
      ),
      invalidateGatewayMcpToolsCache(params.organizationId, server.id, {
        userId,
      }),
    ]);
    if (deleted) {
      await auditLog({
        session: params.session,
        orgId: params.organizationId,
        resourceType: "gatewayMcpUserCredential",
        resourceId: `${server.id}:${userId}`,
        action: "delete",
        before: {
          serverId: server.id,
          serverName: server.name,
          userId,
        },
      });
    }

    return { serverId: server.id, hasUserCredential: false };
  }

  async getDecryptedUserHeader(params: {
    organizationId: string;
    serverId: string;
    userId: string;
    headerName: string | null;
    headerPrefix: string | null;
  }): Promise<DecryptedMcpAuthHeader | null> {
    const encryptedHeaders = await this.repo.findUserCredentialEncryptedHeaders(
      {
        organizationId: params.organizationId,
        serverId: params.serverId,
        userId: params.userId,
      },
    );
    if (!encryptedHeaders) return null;
    return this.decryptHeader({
      encryptedHeaders,
      headerName: params.headerName,
      headerPrefix: params.headerPrefix,
    });
  }

  private decryptRawSecret(params: {
    encryptedHeaders: unknown;
    headerName: string | null;
  }): string | null {
    const parsed = EncryptedMcpAuthHeadersSchema.safeParse(
      params.encryptedHeaders,
    );
    if (!parsed.success) return null;
    const decrypted = decryptSecretHeaders(parsed.data as RequestHeaders);
    const matched = params.headerName
      ? decrypted[params.headerName]
      : undefined;
    const fallback = Object.values(decrypted).find(
      (entry) => entry.value.length > 0,
    );
    const entry = matched ?? fallback;
    if (!entry || entry.value.length === 0) return null;
    return entry.value;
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
