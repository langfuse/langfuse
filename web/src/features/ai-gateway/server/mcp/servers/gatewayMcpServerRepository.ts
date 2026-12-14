import {
  Prisma,
  type GatewayMcpAuthType,
  type GatewayMcpCapability,
  type PrismaClient,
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
  encryptedAuthHeaders: true,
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
  encryptedAuthHeaders: Prisma.JsonValue | null;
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
  }): Promise<GatewayMcpServerWithCredentialsRecord | null> {
    const row = await this.prisma.gatewayMcpServer.findUnique({
      where: {
        organizationId_name: {
          organizationId: params.organizationId,
          name: params.name,
        },
      },
      select: mcpServerSelectWithCredentials,
    });
    return row ? toRecordWithCredentials(row) : null;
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
    encryptedAuthHeaders: Prisma.InputJsonValue | null;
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
        encryptedAuthHeaders:
          params.encryptedAuthHeaders === null
            ? Prisma.DbNull
            : params.encryptedAuthHeaders,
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
    encryptedAuthHeaders?: Prisma.InputJsonValue | null;
    disabledCapabilities?: GatewayMcpCapability[];
    clearUserCredentials?: boolean;
  }): Promise<{
    server: GatewayMcpServerRecord;
    clearedUserIds: string[];
  }> {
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
      ...(params.encryptedAuthHeaders !== undefined
        ? {
            encryptedAuthHeaders:
              params.encryptedAuthHeaders === null
                ? Prisma.DbNull
                : params.encryptedAuthHeaders,
          }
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
      return { server: toSafeRecord(row), clearedUserIds: [] };
    }

    return this.prisma.$transaction(async (tx) => {
      const existingCredentials = await tx.gatewayMcpUserCredential.findMany({
        where: {
          organizationId: params.organizationId,
          serverId: params.id,
        },
        select: { userId: true },
      });
      if (existingCredentials.length > 0) {
        await tx.gatewayMcpUserCredential.deleteMany({
          where: {
            organizationId: params.organizationId,
            serverId: params.id,
          },
        });
      }
      const row = await tx.gatewayMcpServer.update({
        where: {
          id: params.id,
          organizationId: params.organizationId,
        },
        data: updateData,
        select: mcpServerSelectWithCredentials,
      });
      return {
        server: toSafeRecord(row),
        clearedUserIds: existingCredentials.map(({ userId }) => userId),
      };
    });
  }

  async delete(params: {
    organizationId: string;
    id: string;
  }): Promise<{ server: GatewayMcpServerRecord; clearedUserIds: string[] }> {
    return this.prisma.$transaction(async (tx) => {
      const existingCredentials = await tx.gatewayMcpUserCredential.findMany({
        where: {
          organizationId: params.organizationId,
          serverId: params.id,
        },
        select: { userId: true },
      });
      const row = await tx.gatewayMcpServer.delete({
        where: {
          id: params.id,
          organizationId: params.organizationId,
        },
        select: mcpServerSelectWithCredentials,
      });
      return {
        server: toSafeRecord(row),
        clearedUserIds: existingCredentials.map(({ userId }) => userId),
      };
    });
  }

  async findUserCredentialEncryptedHeaders(params: {
    organizationId: string;
    serverId: string;
    userId: string;
  }): Promise<Prisma.JsonValue | null> {
    const row = await this.prisma.gatewayMcpUserCredential.findUnique({
      where: {
        organizationId_serverId_userId: {
          organizationId: params.organizationId,
          serverId: params.serverId,
          userId: params.userId,
        },
      },
      select: { encryptedAuthHeaders: true },
    });
    return row?.encryptedAuthHeaders ?? null;
  }

  async listUserCredentialServerIds(params: {
    organizationId: string;
    userId: string;
    serverIds: readonly string[];
  }): Promise<Set<string>> {
    if (params.serverIds.length === 0) return new Set();
    const rows = await this.prisma.gatewayMcpUserCredential.findMany({
      where: {
        organizationId: params.organizationId,
        userId: params.userId,
        serverId: { in: [...params.serverIds] },
      },
      select: { serverId: true },
    });
    return new Set(rows.map(({ serverId }) => serverId));
  }

  async upsertUserCredential(params: {
    organizationId: string;
    serverId: string;
    userId: string;
    encryptedAuthHeaders: Prisma.InputJsonValue;
  }): Promise<{ id: string }> {
    return this.prisma.gatewayMcpUserCredential.upsert({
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
        encryptedAuthHeaders: params.encryptedAuthHeaders,
      },
      update: {
        encryptedAuthHeaders: params.encryptedAuthHeaders,
      },
      select: { id: true },
    });
  }

  async deleteUserCredential(params: {
    organizationId: string;
    serverId: string;
    userId: string;
  }): Promise<boolean> {
    const deleted = await this.prisma.gatewayMcpUserCredential.deleteMany({
      where: {
        organizationId: params.organizationId,
        serverId: params.serverId,
        userId: params.userId,
      },
    });
    return deleted.count > 0;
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
    hasSharedCredential: row.encryptedAuthHeaders !== null,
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
    encryptedAuthHeaders: row.encryptedAuthHeaders,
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
