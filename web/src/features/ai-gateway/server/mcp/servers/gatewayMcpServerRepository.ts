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

/** Snapshot of OAuth credentials removed by a committed write, used for post-commit RFC 7009 revocation. */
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
      where: {
        id: params.id,
        organizationId: params.organizationId,
      },
      select: selectWithUserCredentialHint(params.userId),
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
    oauthConfig?: GatewayMcpStoredOAuthConfig | null;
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
    expectedUpdatedAt: Date;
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
  } | null> {
    const updateData: Prisma.GatewayMcpServerUpdateManyMutationInput = {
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
      updatedAt: new Date(),
    };

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.gatewayMcpServer.updateMany({
        where: {
          id: params.id,
          organizationId: params.organizationId,
          updatedAt: params.expectedUpdatedAt,
        },
        data: updateData,
      });
      if (updated.count === 0) return null;

      let removedUserCredentials: string[] = [];
      if (params.clearUserCredentials) {
        const rows = await tx.gatewayMcpUserCredential.findMany({
          where: {
            organizationId: params.organizationId,
            serverId: params.id,
          },
          select: { encryptedCredential: true },
        });
        removedUserCredentials = rows.map((r) => r.encryptedCredential);
        await tx.gatewayMcpUserCredential.deleteMany({
          where: {
            organizationId: params.organizationId,
            serverId: params.id,
          },
        });
      }

      const row = await tx.gatewayMcpServer.findFirstOrThrow({
        where: { id: params.id, organizationId: params.organizationId },
        select: params.clearUserCredentials
          ? mcpServerSelectWithCredentials
          : selectWithUserCredentialHint(params.userId),
      });
      return { record: toSafeRecord(row), removedUserCredentials };
    });
  }

  async delete(params: { organizationId: string; id: string }): Promise<{
    record: GatewayMcpServerRecord;
    removedUserCredentials: string[];
  }> {
    return this.prisma.$transaction(async (tx) => {
      // Lock the server row FOR UPDATE before snapshotting credentials so a
      // concurrent callback (FOR SHARE) cannot insert tokens after the read.
      await tx.$queryRaw`
        SELECT id
        FROM gateway_mcp_servers
        WHERE id = ${params.id} AND organization_id = ${params.organizationId}
        FOR UPDATE
      `;
      const rows = await tx.gatewayMcpUserCredential.findMany({
        where: {
          organizationId: params.organizationId,
          serverId: params.id,
        },
        select: { encryptedCredential: true },
      });
      const row = await tx.gatewayMcpServer.delete({
        where: {
          id: params.id,
          organizationId: params.organizationId,
        },
        select: mcpServerSelectWithCredentials,
      });
      return {
        record: toSafeRecord(row),
        removedUserCredentials: rows.map((r) => r.encryptedCredential),
      };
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

  async listUserEncryptedCredentials(params: {
    organizationId: string;
    serverId: string;
  }): Promise<string[]> {
    const rows = await this.prisma.gatewayMcpUserCredential.findMany({
      where: {
        organizationId: params.organizationId,
        serverId: params.serverId,
      },
      select: { encryptedCredential: true },
    });
    return rows.map((row) => row.encryptedCredential);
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

  async updateUserCredentialIfMatches(params: {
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

  async deleteUserCredentialIfMatches(params: {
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

  async upsertUserCredentialIfServerMatches(params: {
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

  async saveOAuthClientRegistration(params: {
    organizationId: string;
    serverId: string;
    expectedAuthType: GatewayMcpAuthType;
    expectedUpdatedAt: Date;
    oauthConfig: GatewayMcpStoredOAuthConfig;
    encryptedClientSecret?: string | null;
    clearUserCredentials?: boolean;
  }): Promise<{
    updated: boolean;
    updatedAt: Date;
    removedUserCredentials: string[];
  }> {
    return this.prisma.$transaction(async (tx) => {
      const nextUpdatedAt = new Date();
      const updated = await tx.gatewayMcpServer.updateMany({
        where: {
          id: params.serverId,
          organizationId: params.organizationId,
          authType: params.expectedAuthType,
          updatedAt: params.expectedUpdatedAt,
        },
        data: {
          oauthConfig: params.oauthConfig,
          updatedAt: nextUpdatedAt,
          ...(params.encryptedClientSecret !== undefined
            ? { encryptedCredential: params.encryptedClientSecret }
            : {}),
        },
      });
      if (updated.count === 0) {
        return {
          updated: false,
          updatedAt: params.expectedUpdatedAt,
          removedUserCredentials: [],
        };
      }

      let removedUserCredentials: string[] = [];
      if (params.clearUserCredentials) {
        const rows = await tx.gatewayMcpUserCredential.findMany({
          where: {
            organizationId: params.organizationId,
            serverId: params.serverId,
          },
          select: { encryptedCredential: true },
        });
        removedUserCredentials = rows.map((r) => r.encryptedCredential);
        await tx.gatewayMcpUserCredential.deleteMany({
          where: {
            organizationId: params.organizationId,
            serverId: params.serverId,
          },
        });
      }

      return {
        updated: true,
        updatedAt: nextUpdatedAt,
        removedUserCredentials,
      };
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
  const oauthConfig = parseStoredOAuthConfig(row.oauthConfig);
  const hasSharedCredential =
    row.authType === "API_KEY_SHARED" && row.encryptedCredential !== null;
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
    oauthConfig,
    hasSharedCredential,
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
