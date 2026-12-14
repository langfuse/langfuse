import type {
  GatewayMcpAuthType,
  GatewayMcpCapability,
  Prisma,
  PrismaClient,
} from "@langfuse/shared/src/db";
import { escapeSqlLikePattern } from "@langfuse/shared/src/server";

const mcpServerSelectWithCredentials = {
  id: true,
  organizationId: true,
  name: true,
  url: true,
  authType: true,
  authHeaderName: true,
  authHeaderPrefix: true,
  encryptedCredential: true,
  disabledCapabilities: true,
  createdBy: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.GatewayMcpServerSelect;

type GatewayMcpServerRawRecord = Prisma.GatewayMcpServerGetPayload<{
  select: typeof mcpServerSelectWithCredentials;
}>;

export type GatewayMcpServerRecord = {
  id: string;
  organizationId: string;
  name: string;
  url: string;
  authType: GatewayMcpAuthType;
  authHeaderName: string | null;
  authHeaderPrefix: string | null;
  hasSharedCredential: boolean;
  disabledCapabilities: GatewayMcpCapability[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Execution-only record that retains encrypted credentials for resolve and tool discovery. */
export type GatewayMcpServerWithCredentialsRecord = GatewayMcpServerRecord & {
  encryptedCredential: string | null;
};

export class GatewayMcpServerRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async list(params: {
    organizationId: string;
    searchQuery?: string;
    page: number;
    limit: number;
  }): Promise<{ servers: GatewayMcpServerRecord[]; totalCount: number }> {
    const where = buildSearchWhere(params.organizationId, params.searchQuery);

    const [servers, totalCount] = await Promise.all([
      this.prisma.gatewayMcpServer.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: params.page * params.limit,
        take: params.limit,
        select: mcpServerSelectWithCredentials,
      }),
      this.prisma.gatewayMcpServer.count({ where }),
    ]);

    return { servers: servers.map(toSafeRecord), totalCount };
  }

  async listMatching(params: {
    organizationId: string;
    searchQuery?: string;
  }): Promise<{ id: string; name: string }[]> {
    const where = buildSearchWhere(params.organizationId, params.searchQuery);
    return this.prisma.gatewayMcpServer.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, name: true },
    });
  }

  async findByNameWithCredentials(params: {
    organizationId: string;
    name: string;
    userId?: string;
  }): Promise<
    | (GatewayMcpServerWithCredentialsRecord & {
        userEncryptedCredential?: string | null;
      })
    | null
  > {
    const row = await this.prisma.gatewayMcpServer.findUnique({
      where: {
        organizationId_name: {
          organizationId: params.organizationId,
          name: params.name,
        },
      },
      select: {
        ...mcpServerSelectWithCredentials,
        ...(params.userId
          ? {
              userCredentials: {
                where: { userId: params.userId },
                take: 1,
                select: { encryptedCredential: true },
              },
            }
          : {}),
      },
    });
    if (!row) return null;
    const base = toRecordWithCredentials(row);
    if (!params.userId) return base;
    const userCredentials =
      "userCredentials" in row && Array.isArray(row.userCredentials)
        ? (row.userCredentials as Array<{ encryptedCredential: string }>)
        : [];
    return {
      ...base,
      userEncryptedCredential: userCredentials[0]?.encryptedCredential ?? null,
    };
  }

  async findById(params: {
    organizationId: string;
    id: string;
  }): Promise<GatewayMcpServerRecord | null> {
    const row = await this.prisma.gatewayMcpServer.findFirst({
      where: {
        id: params.id,
        organizationId: params.organizationId,
      },
      select: mcpServerSelectWithCredentials,
    });
    return row ? toSafeRecord(row) : null;
  }

  async findByIdWithCredentials(params: {
    organizationId: string;
    id: string;
  }): Promise<GatewayMcpServerWithCredentialsRecord | null> {
    const row = await this.prisma.gatewayMcpServer.findFirst({
      where: {
        id: params.id,
        organizationId: params.organizationId,
      },
      select: mcpServerSelectWithCredentials,
    });
    return row ? toRecordWithCredentials(row) : null;
  }

  async countByOrganization(organizationId: string): Promise<number> {
    return this.prisma.gatewayMcpServer.count({
      where: { organizationId },
    });
  }

  async create(params: {
    organizationId: string;
    name: string;
    url: string;
    authType: GatewayMcpAuthType;
    authHeaderName: string | null;
    authHeaderPrefix: string | null;
    encryptedCredential: string | null;
    disabledCapabilities: GatewayMcpCapability[];
    createdBy: string | null;
  }): Promise<GatewayMcpServerRecord> {
    const row = await this.prisma.gatewayMcpServer.create({
      data: {
        organizationId: params.organizationId,
        name: params.name,
        url: params.url,
        authType: params.authType,
        authHeaderName: params.authHeaderName,
        authHeaderPrefix: params.authHeaderPrefix,
        encryptedCredential: params.encryptedCredential,
        disabledCapabilities: params.disabledCapabilities,
        createdBy: params.createdBy,
      },
      select: mcpServerSelectWithCredentials,
    });
    return toSafeRecord(row);
  }

  async update(params: {
    organizationId: string;
    id: string;
    name?: string;
    url?: string;
    authType?: GatewayMcpAuthType;
    authHeaderName?: string | null;
    authHeaderPrefix?: string | null;
    encryptedCredential?: string | null;
    disabledCapabilities?: GatewayMcpCapability[];
    clearUserCredentials?: boolean;
  }): Promise<GatewayMcpServerRecord> {
    const updateData: Prisma.GatewayMcpServerUpdateInput = {
      ...(params.name !== undefined ? { name: params.name } : {}),
      ...(params.url !== undefined ? { url: params.url } : {}),
      ...(params.authType !== undefined ? { authType: params.authType } : {}),
      ...(params.authHeaderName !== undefined
        ? { authHeaderName: params.authHeaderName }
        : {}),
      ...(params.authHeaderPrefix !== undefined
        ? { authHeaderPrefix: params.authHeaderPrefix }
        : {}),
      ...(params.encryptedCredential !== undefined
        ? { encryptedCredential: params.encryptedCredential }
        : {}),
      ...(params.disabledCapabilities !== undefined
        ? { disabledCapabilities: params.disabledCapabilities }
        : {}),
    };

    if (!params.clearUserCredentials) {
      const row = await this.prisma.gatewayMcpServer.update({
        where: {
          id: params.id,
          organizationId: params.organizationId,
        },
        data: updateData,
        select: mcpServerSelectWithCredentials,
      });
      return toSafeRecord(row);
    }

    return this.prisma.$transaction(async (tx) => {
      // Update the parent server row first to acquire its row lock in the same
      // order as upsertUserCredential (FOR SHARE), preventing TOCTOU races and deadlocks.
      const row = await tx.gatewayMcpServer.update({
        where: {
          id: params.id,
          organizationId: params.organizationId,
        },
        data: updateData,
        select: mcpServerSelectWithCredentials,
      });
      await tx.gatewayMcpUserCredential.deleteMany({
        where: {
          organizationId: params.organizationId,
          serverId: params.id,
        },
      });
      return toSafeRecord(row);
    });
  }

  async delete(params: {
    organizationId: string;
    id: string;
  }): Promise<GatewayMcpServerRecord> {
    const row = await this.prisma.gatewayMcpServer.delete({
      where: {
        id: params.id,
        organizationId: params.organizationId,
      },
      select: mcpServerSelectWithCredentials,
    });
    return toSafeRecord(row);
  }

  async findUserEncryptedCredential(params: {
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

  async listUserCredentialHints(params: {
    organizationId: string;
    userId: string;
    serverIds: readonly string[];
  }): Promise<Map<string, string | null>> {
    if (params.serverIds.length === 0) return new Map();
    const rows = await this.prisma.gatewayMcpUserCredential.findMany({
      where: {
        organizationId: params.organizationId,
        userId: params.userId,
        serverId: { in: [...params.serverIds] },
      },
      select: { serverId: true, displaySecretKey: true },
    });
    return new Map(
      rows.map(({ serverId, displaySecretKey }) => [
        serverId,
        displaySecretKey,
      ]),
    );
  }

  async upsertUserCredential(params: {
    organizationId: string;
    serverId: string;
    userId: string;
    encryptedCredential: string;
    displaySecretKey: string;
    expectedServer: {
      urlOrigin: string;
      authHeaderName: string;
      authHeaderPrefix: string | null;
    };
  }): Promise<{ id: string } | null> {
    return this.prisma.$transaction(async (tx) => {
      const [currentServer] = await tx.$queryRaw<
        Array<{
          url: string;
          auth_type: GatewayMcpAuthType;
          auth_header_name: string | null;
          auth_header_prefix: string | null;
        }>
      >`
        SELECT "url", "auth_type", "auth_header_name", "auth_header_prefix"
        FROM "gateway_mcp_servers"
        WHERE "id" = ${params.serverId} AND "organization_id" = ${params.organizationId}
        FOR SHARE
      `;
      if (
        !currentServer ||
        currentServer.auth_type !== "API_KEY_USER" ||
        new URL(currentServer.url).origin !== params.expectedServer.urlOrigin ||
        currentServer.auth_header_name !==
          params.expectedServer.authHeaderName ||
        currentServer.auth_header_prefix !==
          params.expectedServer.authHeaderPrefix
      ) {
        return null;
      }

      return tx.gatewayMcpUserCredential.upsert({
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
        },
        update: {
          encryptedCredential: params.encryptedCredential,
          displaySecretKey: params.displaySecretKey,
        },
        select: { id: true },
      });
    });
  }

  async listUserCredentials(params: {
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

  async deleteUserCredentials(params: {
    organizationId: string;
    serverId: string;
    userIds: readonly string[];
  }): Promise<Array<{ id: string; userId: string }>> {
    if (params.userIds.length === 0) return [];
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.gatewayMcpUserCredential.findMany({
        where: {
          organizationId: params.organizationId,
          serverId: params.serverId,
          userId: { in: [...params.userIds] },
        },
        select: { id: true, userId: true },
      });
      if (existing.length > 0) {
        await tx.gatewayMcpUserCredential.deleteMany({
          where: { id: { in: existing.map(({ id }) => id) } },
        });
      }
      return existing;
    });
  }
}

function toSafeRecord(row: GatewayMcpServerRawRecord): GatewayMcpServerRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    url: row.url,
    authType: row.authType,
    authHeaderName: row.authHeaderName,
    authHeaderPrefix: row.authHeaderPrefix,
    hasSharedCredential: row.encryptedCredential !== null,
    disabledCapabilities: row.disabledCapabilities,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toRecordWithCredentials(
  row: GatewayMcpServerRawRecord,
): GatewayMcpServerWithCredentialsRecord {
  return {
    ...toSafeRecord(row),
    encryptedCredential: row.encryptedCredential,
  };
}

function buildSearchWhere(
  organizationId: string,
  searchQuery?: string,
): Prisma.GatewayMcpServerWhereInput {
  return {
    organizationId,
    ...(searchQuery
      ? {
          OR: [
            {
              name: {
                contains: escapeSqlLikePattern(searchQuery),
                mode: "insensitive",
              },
            },
            {
              url: {
                contains: escapeSqlLikePattern(searchQuery),
                mode: "insensitive",
              },
            },
          ],
        }
      : {}),
  };
}
