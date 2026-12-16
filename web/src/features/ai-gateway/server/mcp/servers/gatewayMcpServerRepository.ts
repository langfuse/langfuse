import {
  type GatewayMcpAuthType,
  type GatewayMcpCapability,
  Prisma,
  type PrismaClient,
} from "@langfuse/shared/src/db";
import { escapeSqlLikePattern } from "@langfuse/shared/src/server";

import {
  type GatewayMcpStoredOAuthConfig,
  GatewayMcpStoredOAuthConfigSchema,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

const mcpServerSelectWithCredentials = {
  id: true,
  organizationId: true,
  name: true,
  url: true,
  authType: true,
  authHeaderName: true,
  authHeaderPrefix: true,
  oauthConfig: true,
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
  oauthConfig: GatewayMcpStoredOAuthConfig | null;
  hasSharedCredential: boolean;
  hasUserCredential: boolean;
  userCredentialDisplayKey: string | null;
  userCredentialExpiresAt: Date | null;
  disabledCapabilities: GatewayMcpCapability[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Execution-only record that retains encrypted credentials for resolve and tool discovery. */
export type GatewayMcpServerWithCredentialsRecord = GatewayMcpServerRecord & {
  encryptedCredential: string | null;
};

export type RemovedOAuthCredentialsSnapshot = {
  oauthConfig: GatewayMcpStoredOAuthConfig | null;
  encryptedCredential: string | null;
  userEncryptedCredentials: string[];
};

export class GatewayMcpServerRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async list(params: {
    organizationId: string;
    searchQuery?: string;
    page: number;
    limit: number;
    userId?: string;
  }): Promise<{ servers: GatewayMcpServerRecord[]; totalCount: number }> {
    const where = buildSearchWhere(params.organizationId, params.searchQuery);

    const [servers, totalCount] = await Promise.all([
      this.prisma.gatewayMcpServer.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: params.page * params.limit,
        take: params.limit,
        select: selectWithUserCredentialHint(params.userId),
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

  async listAllNames(
    organizationId: string,
  ): Promise<{ id: string; name: string }[]> {
    return this.prisma.gatewayMcpServer.findMany({
      where: { organizationId },
      orderBy: [{ name: "asc" }, { id: "asc" }],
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
    userId?: string;
  }): Promise<GatewayMcpServerRecord | null> {
    const row = await this.prisma.gatewayMcpServer.findFirst({
      where: { id: params.id, organizationId: params.organizationId },
      select: selectWithUserCredentialHint(params.userId),
    });
    return row ? toSafeRecord(row) : null;
  }

  async findByIdWithCredentials(params: {
    organizationId: string;
    id: string;
  }): Promise<GatewayMcpServerWithCredentialsRecord | null> {
    const row = await this.prisma.gatewayMcpServer.findFirst({
      where: { id: params.id, organizationId: params.organizationId },
      select: mcpServerSelectWithCredentials,
    });
    return row ? toRecordWithCredentials(row) : null;
  }

  async countByOrganization(
    organizationId: string,
    db: PrismaClient | Prisma.TransactionClient = this.prisma,
  ): Promise<number> {
    return db.gatewayMcpServer.count({ where: { organizationId } });
  }

  async create(
    params: {
      organizationId: string;
      name: string;
      url: string;
      authType: GatewayMcpAuthType;
      authHeaderName: string | null;
      authHeaderPrefix: string | null;
      oauthConfig?: GatewayMcpStoredOAuthConfig | null;
      encryptedCredential: string | null;
      disabledCapabilities: GatewayMcpCapability[];
      createdBy: string | null;
    },
    db: PrismaClient | Prisma.TransactionClient = this.prisma,
  ): Promise<GatewayMcpServerRecord> {
    const row = await db.gatewayMcpServer.create({
      data: {
        organizationId: params.organizationId,
        name: params.name,
        url: params.url,
        authType: params.authType,
        authHeaderName: params.authHeaderName,
        authHeaderPrefix: params.authHeaderPrefix,
        oauthConfig: params.oauthConfig ?? Prisma.DbNull,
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
    authHeaderName?: string | null;
    authHeaderPrefix?: string | null;
    oauthConfig?: GatewayMcpStoredOAuthConfig | null;
    encryptedCredential?: string | null;
    disabledCapabilities?: GatewayMcpCapability[];
    clearUserCredentials?: boolean;
    userId?: string;
  }): Promise<{
    record: GatewayMcpServerRecord;
    removedUserCredentials: string[];
  }> {
    return this.prisma.$transaction(async (tx) => {
      const removedUserCredentials = params.clearUserCredentials
        ? await listUserEncryptedCredentials(
            tx,
            params.organizationId,
            params.id,
          )
        : [];

      const row = await tx.gatewayMcpServer.update({
        where: { id: params.id, organizationId: params.organizationId },
        data: {
          ...(params.authHeaderName !== undefined
            ? { authHeaderName: params.authHeaderName }
            : {}),
          ...(params.authHeaderPrefix !== undefined
            ? { authHeaderPrefix: params.authHeaderPrefix }
            : {}),
          ...(params.oauthConfig !== undefined
            ? { oauthConfig: params.oauthConfig ?? Prisma.DbNull }
            : {}),
          ...(params.encryptedCredential !== undefined
            ? { encryptedCredential: params.encryptedCredential }
            : {}),
          ...(params.disabledCapabilities !== undefined
            ? { disabledCapabilities: params.disabledCapabilities }
            : {}),
          ...(params.clearUserCredentials
            ? { userCredentials: { deleteMany: {} } }
            : {}),
        },
        select: params.clearUserCredentials
          ? mcpServerSelectWithCredentials
          : selectWithUserCredentialHint(params.userId),
      });

      return { record: toSafeRecord(row), removedUserCredentials };
    });
  }

  async delete(params: {
    organizationId: string;
    id: string;
  }): Promise<{ removedUserCredentials: string[] }> {
    return this.prisma.$transaction(async (tx) => {
      const removedUserCredentials = await listUserEncryptedCredentials(
        tx,
        params.organizationId,
        params.id,
      );
      await tx.gatewayMcpServer.delete({
        where: { id: params.id, organizationId: params.organizationId },
      });
      return { removedUserCredentials };
    });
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

  async upsertUserCredential(params: {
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

  async saveOAuthClientRegistration(params: {
    organizationId: string;
    serverId: string;
    oauthConfig: GatewayMcpStoredOAuthConfig;
    encryptedClientSecret?: string | null;
    clearUserCredentials?: boolean;
  }): Promise<{ removedUserCredentials: string[] }> {
    return this.prisma.$transaction(async (tx) => {
      const removedUserCredentials = params.clearUserCredentials
        ? await listUserEncryptedCredentials(
            tx,
            params.organizationId,
            params.serverId,
          )
        : [];

      await tx.gatewayMcpServer.update({
        where: { id: params.serverId, organizationId: params.organizationId },
        data: {
          oauthConfig: params.oauthConfig,
          ...(params.encryptedClientSecret !== undefined
            ? { encryptedCredential: params.encryptedClientSecret }
            : {}),
          ...(params.clearUserCredentials
            ? { userCredentials: { deleteMany: {} } }
            : {}),
        },
      });
      return { removedUserCredentials };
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
          expiresAt: true,
          createdAt: true,
          updatedAt: true,
          user: { select: { id: true, name: true, email: true, image: true } },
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
  }): Promise<
    Array<{ id: string; userId: string; encryptedCredential: string }>
  > {
    if (params.userIds.length === 0) return [];
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.gatewayMcpUserCredential.findMany({
        where: {
          organizationId: params.organizationId,
          serverId: params.serverId,
          userId: { in: [...params.userIds] },
        },
        select: { id: true, userId: true, encryptedCredential: true },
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

async function listUserEncryptedCredentials(
  tx: Prisma.TransactionClient,
  organizationId: string,
  serverId: string,
): Promise<string[]> {
  const rows = await tx.gatewayMcpUserCredential.findMany({
    where: { organizationId, serverId },
    select: { encryptedCredential: true },
  });
  return rows.map((row) => row.encryptedCredential);
}

function selectWithUserCredentialHint(userId?: string) {
  return {
    ...mcpServerSelectWithCredentials,
    ...(userId
      ? {
          userCredentials: {
            where: { userId },
            take: 1,
            select: { displaySecretKey: true, expiresAt: true },
          },
        }
      : {}),
  } satisfies Prisma.GatewayMcpServerSelect;
}

function parseStoredOAuthConfig(
  raw: unknown,
): GatewayMcpStoredOAuthConfig | null {
  if (raw === null || raw === undefined) return null;
  const parsed = GatewayMcpStoredOAuthConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function toSafeRecord(
  row: GatewayMcpServerRawRecord & {
    userCredentials?: Array<{
      displaySecretKey: string | null;
      expiresAt: Date | null;
    }>;
  },
): GatewayMcpServerRecord {
  const userCredential =
    row.authType === "API_KEY_USER" || row.authType === "OAUTH_USER"
      ? row.userCredentials?.[0]
      : undefined;

  return {
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    url: row.url,
    authType: row.authType,
    authHeaderName: row.authHeaderName,
    authHeaderPrefix: row.authHeaderPrefix,
    oauthConfig: parseStoredOAuthConfig(row.oauthConfig),
    hasSharedCredential:
      row.authType === "API_KEY_SHARED" && row.encryptedCredential !== null,
    hasUserCredential: userCredential !== undefined,
    userCredentialDisplayKey: userCredential?.displaySecretKey ?? null,
    userCredentialExpiresAt: userCredential?.expiresAt ?? null,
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
