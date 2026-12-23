import {
  ProtocolError,
  SdkError,
  SdkErrorCode,
} from "@modelcontextprotocol/client";
import {
  InvalidRequestError,
  LangfuseNotFoundError,
  ServiceUnavailableError,
} from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { decrypt, encrypt } from "@langfuse/shared/encryption";
import { logger } from "@langfuse/shared/src/server";
import { redactApiKey } from "@langfuse/shared/src/server/auth/apiKeys";

import { invalidateGatewayMcpUserCredentialCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import {
  GatewayMcpAuthHeaderNameSchema,
  GatewayMcpAuthHeaderValueSchema,
  type GatewayMcpUserCredentialRow,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
import {
  classifyMcpClientError,
  type DecryptedMcpAuthHeader,
  withGatewayMcpClient,
} from "./gatewayMcpClient";
import { GatewayMcpServerRepository } from "./gatewayMcpServerRepository";
import { invalidateGatewayMcpToolsCache } from "./gatewayMcpToolsCache";

const MIN_KEY_LENGTH_FOR_SUFFIX = 9;
const JSONRPC_METHOD_NOT_FOUND = -32601;

export class GatewayMcpCredentialService {
  private readonly repo: GatewayMcpServerRepository;
  private readonly oauthService: GatewayMcpOAuthService;

  constructor(prisma: PrismaClient) {
    this.repo = new GatewayMcpServerRepository(prisma);
    this.oauthService = new GatewayMcpOAuthService(prisma);
  }

  encryptCredential(secretValue: string): string {
    return encrypt(parseSecretValue(secretValue));
  }

  buildHeader(params: {
    headerName: string;
    headerPrefix: string | null;
    secretValue: string;
  }): DecryptedMcpAuthHeader {
    return {
      name: params.headerName,
      value: formatHeaderValue(
        params.headerPrefix,
        parseSecretValue(params.secretValue),
      ),
    };
  }

  async verifyHeader(params: {
    url: string;
    header: DecryptedMcpAuthHeader;
  }): Promise<void> {
    try {
      await withGatewayMcpClient(
        {
          url: params.url,
          authHeader: params.header,
          logContext: "GatewayMcpCredentialService",
        },
        async (client, requestOptions) => {
          const capabilities = client.getServerCapabilities();
          const probeMethod = selectVerificationProbeMethod(capabilities);
          try {
            await client.request({ method: probeMethod }, requestOptions);
          } catch (error) {
            // Non-2xx HTTP responses after connect() already throw McpClientHttpError
            // at the fetch boundary. On HTTP 2xx, only tolerate -32601 (method not
            // found) or strict SDK result-shape mismatches; reject real RPC errors.
            if (
              (ProtocolError.isInstance(error) &&
                error.code === JSONRPC_METHOD_NOT_FOUND) ||
              (SdkError.isInstance(error) &&
                (error.code === SdkErrorCode.InvalidResult ||
                  error.code === SdkErrorCode.UnsupportedResultType))
            ) {
              return;
            }
            throw error;
          }
        },
      );
    } catch (error) {
      throw mapVerificationError(error);
    }
  }

  decryptHeader(params: {
    encryptedCredential: string | null;
    headerName: string | null;
    headerPrefix: string | null;
  }): DecryptedMcpAuthHeader | null {
    if (!params.encryptedCredential || !params.headerName) return null;
    const validHeaderName = GatewayMcpAuthHeaderNameSchema.safeParse(
      params.headerName,
    );
    if (!validHeaderName.success) return null;
    let rawSecret: string;
    try {
      rawSecret = decrypt(params.encryptedCredential);
    } catch (error) {
      logger.error("Failed to decrypt MCP credential", error);
      return null;
    }
    const trimmedSecret = rawSecret.trim();
    if (!trimmedSecret) return null;
    if (trimmedSecret.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmedSecret) as { kind?: unknown };
        if (parsed && parsed.kind === "oauth_token") return null;
      } catch {
        // Plain API key that happens to begin with `{`.
      }
    }
    return {
      name: validHeaderName.data,
      value: formatHeaderValue(params.headerPrefix, trimmedSecret),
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
    if (
      server.type !== "REMOTE" ||
      !server.url ||
      server.authType !== "API_KEY_USER" ||
      !server.authHeaderName
    ) {
      throw new InvalidRequestError(
        "This MCP server does not accept per-user API keys",
      );
    }

    const validSecret = parseSecretValue(params.apiKey);
    await this.verifyHeader({
      url: server.url,
      header: this.buildHeader({
        headerName: server.authHeaderName,
        headerPrefix: server.authHeaderPrefix,
        secretValue: validSecret,
      }),
    });
    const encryptedCredential = encrypt(validSecret);
    const displaySecretKey =
      validSecret.length < MIN_KEY_LENGTH_FOR_SUFFIX
        ? "..."
        : redactApiKey(validSecret);
    const userId = params.session.user.id;
    const saved = await this.repo.upsertUserCredential({
      organizationId: params.organizationId,
      serverId: server.id,
      userId,
      encryptedCredential,
      displaySecretKey,
    });

    await invalidateUserCredentialCaches(
      params.organizationId,
      { id: server.id, updatedAt: saved.serverUpdatedAt },
      [userId],
    );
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
    await this.removeUserCredentials({
      organizationId: params.organizationId,
      serverId: params.serverId,
      userIds: [params.session.user.id],
      action: "delete",
      session: params.session,
    });
    return { serverId: params.serverId, hasUserCredential: false };
  }

  async listUserCredentials(params: {
    organizationId: string;
    serverId: string;
    searchQuery?: string;
    page: number;
    limit: number;
  }): Promise<{
    credentials: GatewayMcpUserCredentialRow[];
    totalCount: number;
  }> {
    const server = await this.repo.findById({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server) {
      throw new LangfuseNotFoundError("MCP server not found");
    }
    if (
      server.authType !== "API_KEY_USER" &&
      server.authType !== "OAUTH_USER"
    ) {
      return { credentials: [], totalCount: 0 };
    }
    const { credentials, totalCount } = await this.repo.listUserCredentials({
      organizationId: params.organizationId,
      serverId: server.id,
      searchQuery: params.searchQuery,
      page: params.page,
      limit: params.limit,
    });
    return {
      credentials: credentials.map((row) => ({
        id: row.id,
        userId: row.userId,
        user: {
          id: row.user.id,
          name: row.user.name,
          email: row.user.email,
          image: row.user.image,
        },
        displaySecretKey: row.displaySecretKey,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      totalCount,
    };
  }

  async revokeUserCredentials(params: {
    organizationId: string;
    serverId: string;
    userIds: readonly string[];
    session: OrgAuthedContext["session"];
  }): Promise<{ revokedCount: number }> {
    const revokedCount = await this.removeUserCredentials({
      organizationId: params.organizationId,
      serverId: params.serverId,
      userIds: params.userIds,
      action: "revoke",
      session: params.session,
    });
    return { revokedCount };
  }

  private async removeUserCredentials(params: {
    organizationId: string;
    serverId: string;
    userIds: readonly string[];
    action: "delete" | "revoke";
    session: OrgAuthedContext["session"];
  }): Promise<number> {
    const server = await this.repo.findByIdWithCredentials({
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

    if (server.authType === "OAUTH_USER" && deletedRows.length > 0) {
      this.oauthService.scheduleRemovedOAuthRevocation({
        oauthConfig: server.oauthConfig,
        encryptedCredential: server.encryptedCredential,
        userEncryptedCredentials: deletedRows.map(
          (row) => row.encryptedCredential,
        ),
      });
    }

    await invalidateUserCredentialCaches(
      params.organizationId,
      server,
      uniqueUserIds,
    );

    for (const deleted of deletedRows) {
      await auditLog({
        session: params.session,
        orgId: params.organizationId,
        resourceType: "gatewayMcpUserCredential",
        resourceId: deleted.id,
        action: params.action,
        before: {
          serverId: server.id,
          serverName: server.name,
          userId: deleted.userId,
        },
      });
    }

    return deletedRows.length;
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

function selectVerificationProbeMethod(
  capabilities:
    | { tools?: unknown; prompts?: unknown; resources?: unknown }
    | undefined,
): "tools/list" | "prompts/list" | "resources/list" | "ping" {
  if (capabilities?.tools !== undefined) return "tools/list";
  if (capabilities?.prompts !== undefined) return "prompts/list";
  if (capabilities?.resources !== undefined) return "resources/list";
  return "ping";
}

function mapVerificationError(error: unknown): Error {
  const failure = classifyMcpClientError(error);
  switch (failure.kind) {
    case "blocked":
      return new InvalidRequestError(
        "Configured MCP server URL is blocked or unreachable.",
      );
    case "redirect":
      return new InvalidRequestError(failure.message);
    case "timeout":
      return new ServiceUnavailableError(
        "Timed out reaching the upstream MCP server to verify this API key. Try again.",
      );
    case "http":
      if (failure.status === 401 || failure.status === 403) {
        return new InvalidRequestError(
          `Upstream MCP server rejected this API key (HTTP ${failure.status}). Check your key and try again.`,
        );
      }
      if (failure.status >= 500) {
        return new ServiceUnavailableError(
          `Upstream MCP server returned HTTP ${failure.status} while verifying this API key. Try again.`,
        );
      }
      return new InvalidRequestError(
        `Upstream MCP server returned HTTP ${failure.status} while verifying this API key. Check the server URL and key, then try again.`,
      );
    case "rpc":
    case "too_large":
    case "invalid_response":
      return new InvalidRequestError(
        "Upstream MCP server returned an invalid response while verifying this API key. Check the server URL and key, then try again.",
      );
    case "unreachable":
      return new ServiceUnavailableError(
        "Could not reach the upstream MCP server to verify this API key. Try again.",
      );
  }
}

function formatHeaderValue(
  headerPrefix: string | null,
  secret: string,
): string {
  const trimmedPrefix = headerPrefix?.trim() ?? "";
  return trimmedPrefix ? `${trimmedPrefix} ${secret}` : secret;
}

async function invalidateUserCredentialCaches(
  organizationId: string,
  server: { id: string; updatedAt: Date },
  userIds: readonly string[],
): Promise<void> {
  const serverUpdatedAt = server.updatedAt.getTime();
  await Promise.all([
    invalidateGatewayMcpUserCredentialCache(
      organizationId,
      server.id,
      serverUpdatedAt,
      userIds,
    ),
    ...userIds.map((userId) =>
      invalidateGatewayMcpToolsCache(
        organizationId,
        server.id,
        serverUpdatedAt,
        { userId },
      ),
    ),
  ]);
}

function parseSecretValue(rawValue: string): string {
  const parsed = GatewayMcpAuthHeaderValueSchema.safeParse(rawValue);
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Invalid API key.",
    );
  }
  return parsed.data;
}
