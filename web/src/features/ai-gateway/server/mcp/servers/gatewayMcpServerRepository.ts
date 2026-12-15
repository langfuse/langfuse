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

const mcpServerSelectSafe = {
  id: true,
  organizationId: true,
  name: true,
  url: true,
  authType: true,
  authHeaderName: true,
  authHeaderPrefix: true,
  oauthConfig: true,
  disabledCapabilities: true,
  createdBy: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.GatewayMcpServerSelect;

const mcpServerSelectWithCredentials = {
  ...mcpServerSelectSafe,
  encryptedCredential: true,
} satisfies Prisma.GatewayMcpServerSelect;

type GatewayMcpServerSafeRawRecord = Prisma.GatewayMcpServerGetPayload<{
  select: typeof mcpServerSelectSafe;
}>;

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
        select: selectSafeWithUserCredentialHint(params.userId),
      }),
      this.prisma.gatewayMcpServer.count({ where }),
    ]);

    const sharedCredServerIds = await findSharedCredentialServerIds(
      this.prisma,
      params.organizationId,
      servers.filter((s) => s.authType === "API_KEY_SHARED").map((s) => s.id),
    );

    return {
      servers: servers.map((row) =>
        toSafeRecord(row, sharedCredServerIds.has(row.id)),
      ),
      totalCount,
    };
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
      select: selectSafeWithUserCredentialHint(params.userId),
    });
    if (!row) return null;
    const sharedCredServerIds =
      row.authType === "API_KEY_SHARED"
        ? await findSharedCredentialServerIds(
            this.prisma,
            params.organizationId,
            [row.id],
          )
        : new Set<string>();
    return toSafeRecord(row, sharedCredServerIds.has(row.id));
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
      select: mcpServerSelectSafe,
    });
    return toSafeRecord(
      row,
      params.authType === "API_KEY_SHARED" &&
        params.encryptedCredential !== null,
    );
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

      const removedUserCredentials = params.clearUserCredentials
        ? await deleteAllServerUserCredentialsTx(
            tx,
            params.organizationId,
            params.id,
          )
        : [];

      const row = await tx.gatewayMcpServer.findFirstOrThrow({
        where: { id: params.id, organizationId: params.organizationId },
        select: params.clearUserCredentials
          ? mcpServerSelectSafe
          : selectSafeWithUserCredentialHint(params.userId),
      });
      const sharedCredIds =
        row.authType === "API_KEY_SHARED"
          ? await findSharedCredentialServerIds(tx, params.organizationId, [
              row.id,
            ])
          : new Set<string>();
      return {
        record: toSafeRecord(row, sharedCredIds.has(row.id)),
        removedUserCredentials,
      };
    });
  }

  async delete(params: { organizationId: string; id: string }): Promise<{
    record: GatewayMcpServerRecord;
    removedOAuth: RemovedOAuthCredentialsSnapshot | null;
  }> {
    return this.prisma.$transaction(async (tx) => {
      // Lock the server row FOR UPDATE before deleting user credentials so a
      // concurrent callback (FOR SHARE) cannot insert tokens after the delete.
      await tx.$queryRaw`
        SELECT id
        FROM gateway_mcp_servers
        WHERE id = ${params.id} AND organization_id = ${params.organizationId}
        FOR UPDATE
      `;
      const removedUserCredentials = await deleteAllServerUserCredentialsTx(
        tx,
        params.organizationId,
        params.id,
      );
      const row = await tx.gatewayMcpServer.delete({
        where: {
          id: params.id,
          organizationId: params.organizationId,
        },
        select: mcpServerSelectWithCredentials,
      });
      const oauthConfig = parseStoredOAuthConfig(row.oauthConfig);
      return {
        record: toSafeRecord(
          row,
          row.authType === "API_KEY_SHARED" && row.encryptedCredential !== null,
        ),
        removedOAuth:
          row.authType === "OAUTH_USER" && removedUserCredentials.length > 0
            ? {
                oauthConfig,
                encryptedCredential: row.encryptedCredential,
                userEncryptedCredentials: removedUserCredentials,
              }
            : null,
      };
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

      const removedUserCredentials = params.clearUserCredentials
        ? await deleteAllServerUserCredentialsTx(
            tx,
            params.organizationId,
            params.serverId,
          )
        : [];

      return {
        updated: true,
        updatedAt: nextUpdatedAt,
        removedUserCredentials,
      };
    });
  }
}

async function deleteAllServerUserCredentialsTx(
  tx: Prisma.TransactionClient,
  organizationId: string,
  serverId: string,
): Promise<string[]> {
  const rows = await tx.$queryRaw<Array<{ encrypted_credential: string }>>`
    DELETE FROM gateway_mcp_user_credentials
    WHERE organization_id = ${organizationId}
      AND server_id = ${serverId}
    RETURNING encrypted_credential
  `;
  return rows.map((row) => row.encrypted_credential);
}

async function findSharedCredentialServerIds(
  client: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  serverIds: readonly string[],
): Promise<Set<string>> {
  if (serverIds.length === 0) return new Set();
  const rows = await client.gatewayMcpServer.findMany({
    where: {
      organizationId,
      id: { in: [...serverIds] },
      encryptedCredential: { not: null },
    },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}

function selectSafeWithUserCredentialHint(userId?: string) {
  return {
    ...mcpServerSelectSafe,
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
  row: GatewayMcpServerSafeRawRecord & {
    userCredentials?: Array<{
      displaySecretKey: string | null;
      expiresAt: Date | null;
    }>;
  },
  hasSharedCredential: boolean,
): GatewayMcpServerRecord {
  const oauthConfig = parseStoredOAuthConfig(row.oauthConfig);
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
    hasSharedCredential:
      row.authType === "API_KEY_SHARED" && hasSharedCredential,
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
    ...toSafeRecord(
      row,
      row.authType === "API_KEY_SHARED" && row.encryptedCredential !== null,
    ),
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
