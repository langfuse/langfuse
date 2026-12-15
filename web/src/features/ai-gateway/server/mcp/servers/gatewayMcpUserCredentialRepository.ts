import {
  type GatewayMcpAuthType,
  type Prisma,
  type PrismaClient,
} from "@langfuse/shared/src/db";
import { escapeSqlLikePattern } from "@langfuse/shared/src/server";

export type DeletedMcpUserCredentialRow = {
  id: string;
  userId: string;
  encryptedCredential: string;
};

/**
 * Persistence layer for per-user MCP server credentials (`gateway_mcp_user_credentials`),
 * including CAS token-rotation updates and atomic delete-returning revocation snapshots.
 */
export class GatewayMcpUserCredentialRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findEncryptedCredential(params: {
    organizationId: string;
    serverId: string;
    userId: string;
  }): Promise<string | null> {
    const row = await this.prisma.gatewayMcpUserCredential.findUnique({
      where: {
        organizationId_serverId_userId: {
          organizationId: params.organizationId,
          serverId: params.serverId,
          userId: params.userId,
        },
      },
      select: { encryptedCredential: true },
    });
    return row?.encryptedCredential ?? null;
  }

  async upsert(params: {
    organizationId: string;
    serverId: string;
    userId: string;
    encryptedCredential: string;
    displaySecretKey: string | null;
    expiresAt?: Date | null;
  }): Promise<{ id: string; serverUpdatedAt: Date }> {
    const expiresAt = params.expiresAt ?? null;
    const row = await this.prisma.gatewayMcpUserCredential.upsert({
      where: {
        organizationId_serverId_userId: {
          organizationId: params.organizationId,
          serverId: params.serverId,
          userId: params.userId,
        },
      },
      create: {
        organizationId: params.organizationId,
        serverId: params.serverId,
        userId: params.userId,
        encryptedCredential: params.encryptedCredential,
        displaySecretKey: params.displaySecretKey,
        expiresAt,
      },
      update: {
        encryptedCredential: params.encryptedCredential,
        displaySecretKey: params.displaySecretKey,
        expiresAt,
      },
      select: { id: true, server: { select: { updatedAt: true } } },
    });
    return { id: row.id, serverUpdatedAt: row.server.updatedAt };
  }

  async updateIfMatches(params: {
    organizationId: string;
    serverId: string;
    userId: string;
    previousEncryptedCredential: string;
    encryptedCredential: string;
    expiresAt: Date | null;
  }): Promise<boolean> {
    const result = await this.prisma.gatewayMcpUserCredential.updateMany({
      where: {
        organizationId: params.organizationId,
        serverId: params.serverId,
        userId: params.userId,
        encryptedCredential: params.previousEncryptedCredential,
      },
      data: {
        encryptedCredential: params.encryptedCredential,
        displaySecretKey: null,
        expiresAt: params.expiresAt,
      },
    });
    return result.count > 0;
  }

  async deleteIfMatches(params: {
    organizationId: string;
    serverId: string;
    userId: string;
    previousEncryptedCredential: string;
  }): Promise<boolean> {
    const result = await this.prisma.gatewayMcpUserCredential.deleteMany({
      where: {
        organizationId: params.organizationId,
        serverId: params.serverId,
        userId: params.userId,
        encryptedCredential: params.previousEncryptedCredential,
      },
    });
    return result.count > 0;
  }

  async upsertIfServerMatches(params: {
    organizationId: string;
    serverId: string;
    userId: string;
    expectedAuthType: GatewayMcpAuthType;
    expectedUpdatedAt: Date;
    encryptedCredential: string;
    expiresAt: Date | null;
  }): Promise<{ id: string; serverUpdatedAt: Date } | null> {
    return this.prisma.$transaction(async (tx) => {
      // Lock the parent server row FOR SHARE so concurrent server updates that
      // wipe user credentials serialize cleanly under Postgres READ COMMITTED.
      const matched = await tx.$queryRaw<
        Array<{ id: string; updated_at: Date }>
      >`
        SELECT id, updated_at
        FROM gateway_mcp_servers
        WHERE id = ${params.serverId}
          AND organization_id = ${params.organizationId}
          AND auth_type = ${params.expectedAuthType}::"GatewayMcpAuthType"
          AND updated_at = ${params.expectedUpdatedAt}
        FOR SHARE
      `;
      const server = matched[0];
      if (!server) return null;

      const row = await tx.gatewayMcpUserCredential.upsert({
        where: {
          organizationId_serverId_userId: {
            organizationId: params.organizationId,
            serverId: params.serverId,
            userId: params.userId,
          },
        },
        create: {
          organizationId: params.organizationId,
          serverId: params.serverId,
          userId: params.userId,
          encryptedCredential: params.encryptedCredential,
          displaySecretKey: null,
          expiresAt: params.expiresAt,
        },
        update: {
          encryptedCredential: params.encryptedCredential,
          displaySecretKey: null,
          expiresAt: params.expiresAt,
        },
        select: { id: true },
      });
      return { id: row.id, serverUpdatedAt: server.updated_at };
    });
  }

  async list(params: {
    organizationId: string;
    serverId: string;
    searchQuery?: string;
    page: number;
    limit: number;
  }) {
    const trimmedSearch = params.searchQuery?.trim();
    const escapedSearch = trimmedSearch
      ? escapeSqlLikePattern(trimmedSearch)
      : undefined;
    const where: Prisma.GatewayMcpUserCredentialWhereInput = {
      organizationId: params.organizationId,
      serverId: params.serverId,
      ...(escapedSearch
        ? {
            user: {
              OR: [
                { name: { contains: escapedSearch, mode: "insensitive" } },
                { email: { contains: escapedSearch, mode: "insensitive" } },
              ],
            },
          }
        : {}),
    };

    const [credentials, totalCount] = await Promise.all([
      this.prisma.gatewayMcpUserCredential.findMany({
        where,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        skip: params.page * params.limit,
        take: params.limit,
        select: {
          id: true,
          userId: true,
          displaySecretKey: true,
          expiresAt: true,
          createdAt: true,
          updatedAt: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              image: true,
            },
          },
        },
      }),
      this.prisma.gatewayMcpUserCredential.count({ where }),
    ]);

    return { credentials, totalCount };
  }

  /**
   * Atomically deletes matching user credentials with `DELETE ... RETURNING`
   * and returns the server's current `updatedAt` from the same transaction so
   * callers revoke the exact deleted ciphertexts and invalidate the current cache key.
   */
  async deleteForUsers(params: {
    organizationId: string;
    serverId: string;
    userIds: readonly string[];
  }): Promise<{
    deleted: DeletedMcpUserCredentialRow[];
    serverUpdatedAt: Date | null;
  }> {
    if (params.userIds.length === 0) {
      return { deleted: [], serverUpdatedAt: null };
    }
    return this.prisma.$transaction(async (tx) => {
      const serverRows = await tx.$queryRaw<Array<{ updated_at: Date }>>`
        SELECT updated_at
        FROM gateway_mcp_servers
        WHERE id = ${params.serverId} AND organization_id = ${params.organizationId}
        FOR SHARE
      `;
      const serverUpdatedAt = serverRows[0]?.updated_at ?? null;
      if (!serverUpdatedAt) {
        return { deleted: [], serverUpdatedAt: null };
      }

      const deletedRows = await tx.$queryRaw<
        Array<{ id: string; user_id: string; encrypted_credential: string }>
      >`
        DELETE FROM gateway_mcp_user_credentials
        WHERE organization_id = ${params.organizationId}
          AND server_id = ${params.serverId}
          AND user_id = ANY(${[...params.userIds]}::text[])
        RETURNING id, user_id, encrypted_credential
      `;

      return {
        deleted: deletedRows.map((row) => ({
          id: row.id,
          userId: row.user_id,
          encryptedCredential: row.encrypted_credential,
        })),
        serverUpdatedAt,
      };
    });
  }
}
