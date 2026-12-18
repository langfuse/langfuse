import {
  type GatewayMcpAuthType,
  type GatewayMcpCapability,
  type GatewayMcpServerType,
  Prisma,
  type PrismaClient,
} from "@langfuse/shared/src/db";
import { escapeSqlLikePattern } from "@langfuse/shared/src/server";
import { z } from "zod/v4";

import {
  type GatewayMcpStoredOAuthConfig,
  GatewayMcpStoredOAuthConfigSchema,
  type GatewayMcpVirtualServerSourceRow,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

const StoredVirtualSourcesSchema = z.array(
  z.object({
    serverId: z.string().min(1),
    tools: z.array(z.string().min(1)),
  }),
);

type StoredVirtualSource = z.infer<typeof StoredVirtualSourcesSchema>[number];

export function parseStoredVirtualSources(raw: unknown): StoredVirtualSource[] {
  if (raw === null || raw === undefined) return [];
  const parsed = StoredVirtualSourcesSchema.safeParse(raw);
  return parsed.success ? parsed.data : [];
}

const mcpServerSelectWithCredentials = {
  id: true,
  organizationId: true,
  type: true,
  name: true,
  url: true,
  authType: true,
  authHeaderName: true,
  authHeaderPrefix: true,
  oauthConfig: true,
  encryptedCredential: true,
  disabledCapabilities: true,
  instructions: true,
  virtualSources: true,
  createdBy: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.GatewayMcpServerSelect;

type GatewayMcpServerRawRecord = Prisma.GatewayMcpServerGetPayload<{
  select: typeof mcpServerSelectWithCredentials;
}>;

type SourceServerSummaryRow = {
  id: string;
  name: string;
  authType: GatewayMcpAuthType;
  encryptedCredential: string | null;
  userCredentials?: Array<{
    displaySecretKey: string | null;
    expiresAt: Date | null;
  }>;
};

export type GatewayMcpServerRecord = {
  id: string;
  organizationId: string;
  type: GatewayMcpServerType;
  name: string;
  url: string | null;
  authType: GatewayMcpAuthType;
  authHeaderName: string | null;
  authHeaderPrefix: string | null;
  oauthConfig: GatewayMcpStoredOAuthConfig | null;
  hasSharedCredential: boolean;
  hasUserCredential: boolean;
  userCredentialDisplayKey: string | null;
  userCredentialExpiresAt: Date | null;
  disabledCapabilities: GatewayMcpCapability[];
  instructions: string | null;
  virtualSources: GatewayMcpVirtualServerSourceRow[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Execution-only record that retains encrypted credentials for resolve and tool discovery. */
export type GatewayMcpServerWithCredentialsRecord = GatewayMcpServerRecord & {
  encryptedCredential: string | null;
};

export type GatewayMcpServerWithResolveSources =
  GatewayMcpServerWithCredentialsRecord & {
    userEncryptedCredential?: string | null;
    resolvedVirtualSources?: Array<{
      tools: string[];
      sourceServer: GatewayMcpServerWithCredentialsRecord & {
        userEncryptedCredential?: string | null;
      };
    }>;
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
    type?: GatewayMcpServerType;
    searchQuery?: string;
    page: number;
    limit: number;
    userId?: string;
  }): Promise<{ servers: GatewayMcpServerRecord[]; totalCount: number }> {
    const where = buildSearchWhere(
      params.organizationId,
      params.searchQuery,
      params.type,
    );

    const [rows, totalCount] = await Promise.all([
      this.prisma.gatewayMcpServer.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: params.page * params.limit,
        take: params.limit,
        select: selectWithUserCredentialHint(params.userId),
      }),
      this.prisma.gatewayMcpServer.count({ where }),
    ]);

    const sourceSummaryById = await this.loadSourceSummariesForRows({
      organizationId: params.organizationId,
      rows,
      userId: params.userId,
    });

    return {
      servers: rows.map((row) => toSafeRecord(row, sourceSummaryById)),
      totalCount,
    };
  }

  async listSelectableRemote(params: {
    organizationId: string;
    userId?: string;
    searchQuery?: string;
    excludeIds?: readonly string[];
    limit: number;
  }): Promise<{ servers: GatewayMcpServerRecord[]; totalCount: number }> {
    const baseWhere = buildSearchWhere(
      params.organizationId,
      params.searchQuery,
      "REMOTE",
    );
    const where: Prisma.GatewayMcpServerWhereInput =
      params.excludeIds && params.excludeIds.length > 0
        ? { ...baseWhere, id: { notIn: [...params.excludeIds] } }
        : baseWhere;

    const [rows, totalCount] = await Promise.all([
      this.prisma.gatewayMcpServer.findMany({
        where,
        orderBy: [{ name: "asc" }],
        take: params.limit,
        select: selectWithUserCredentialHint(params.userId),
      }),
      this.prisma.gatewayMcpServer.count({
        where: { organizationId: params.organizationId, type: "REMOTE" },
      }),
    ]);
    return {
      servers: rows.map((row) => toSafeRecord(row)),
      totalCount,
    };
  }

  async listMatching(params: {
    organizationId: string;
    type?: GatewayMcpServerType;
    searchQuery?: string;
  }): Promise<{ id: string; name: string }[]> {
    const where = buildSearchWhere(
      params.organizationId,
      params.searchQuery,
      params.type,
    );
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
  }): Promise<GatewayMcpServerWithResolveSources | null> {
    const row = await this.prisma.gatewayMcpServer.findUnique({
      where: {
        organizationId_name: {
          organizationId: params.organizationId,
          name: params.name,
        },
      },
      select: selectWithUserEncryptedCredential(params.userId),
    });
    if (!row) return null;

    const userEncryptedCredential = params.userId
      ? extractSingleEncryptedCredential(row)
      : undefined;

    if (row.type !== "VIRTUAL") {
      return {
        ...toRecordWithCredentials(row),
        ...(params.userId ? { userEncryptedCredential } : {}),
      };
    }

    const storedSources = parseStoredVirtualSources(row.virtualSources);
    const sourceRows = await this.findManyByIdsWithCredentials({
      organizationId: params.organizationId,
      ids: storedSources.map(({ serverId }) => serverId),
      userId: params.userId,
    });
    const sourceById = new Map(sourceRows.map((source) => [source.id, source]));
    const resolvedVirtualSources = storedSources.flatMap((source) => {
      const matched = sourceById.get(source.serverId);
      return matched ? [{ tools: source.tools, sourceServer: matched }] : [];
    });

    return {
      ...toRecordWithCredentials(row),
      resolvedVirtualSources,
    };
  }

  async findManyByIdsWithCredentials(params: {
    organizationId: string;
    ids: readonly string[];
    userId?: string;
  }): Promise<
    Array<
      GatewayMcpServerWithCredentialsRecord & {
        userEncryptedCredential?: string | null;
      }
    >
  > {
    if (params.ids.length === 0) return [];
    const rows = await this.prisma.gatewayMcpServer.findMany({
      where: {
        organizationId: params.organizationId,
        id: { in: [...params.ids] },
        type: "REMOTE",
      },
      select: selectWithUserEncryptedCredential(params.userId),
    });
    return rows.map((row) => ({
      ...toRecordWithCredentials(row),
      ...(params.userId
        ? { userEncryptedCredential: extractSingleEncryptedCredential(row) }
        : {}),
    }));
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
    if (!row) return null;
    const sourceSummaryById = await this.loadSourceSummariesForRows({
      organizationId: params.organizationId,
      rows: [row],
      userId: params.userId,
    });
    return toSafeRecord(row, sourceSummaryById);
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

  async lockAndFindRemoteServersByIds(
    organizationId: string,
    ids: readonly string[],
    db: PrismaClient | Prisma.TransactionClient = this.prisma,
  ): Promise<Array<{ id: string; name: string }>> {
    if (ids.length === 0) return [];
    const sortedUniqueIds = [...new Set(ids)].sort();
    return db.$queryRaw<Array<{ id: string; name: string }>>(Prisma.sql`
      SELECT "id", "name"
      FROM "gateway_mcp_servers"
      WHERE "organization_id" = ${organizationId}
        AND "id" IN (${Prisma.join(sortedUniqueIds)})
        AND "type" = 'REMOTE'::"GatewayMcpServerType"
      ORDER BY "id"
      FOR SHARE
    `);
  }

  async countByOrganization(
    organizationId: string,
    db: PrismaClient | Prisma.TransactionClient = this.prisma,
    type?: GatewayMcpServerType,
  ): Promise<number> {
    return db.gatewayMcpServer.count({
      where: {
        organizationId,
        ...(type ? { type } : {}),
      },
    });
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
        type: "REMOTE",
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

  async createVirtual(
    params: {
      organizationId: string;
      name: string;
      instructions: string | null;
      sources: ReadonlyArray<{ serverId: string; tools: string[] }>;
      createdBy: string | null;
      userId?: string;
    },
    db: PrismaClient | Prisma.TransactionClient = this.prisma,
  ): Promise<GatewayMcpServerRecord> {
    const row = await db.gatewayMcpServer.create({
      data: {
        organizationId: params.organizationId,
        type: "VIRTUAL",
        name: params.name,
        url: null,
        authType: "NONE",
        instructions: params.instructions,
        virtualSources: params.sources as unknown as Prisma.InputJsonValue,
        createdBy: params.createdBy,
      },
      select: selectWithUserCredentialHint(params.userId),
    });
    const sourceSummaryById = await this.loadSourceSummariesForRows({
      organizationId: params.organizationId,
      rows: [row],
      userId: params.userId,
      db,
    });
    return toSafeRecord(row, sourceSummaryById);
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

  async updateVirtual(
    params: {
      organizationId: string;
      id: string;
      instructions?: string | null;
      sources?: ReadonlyArray<{ serverId: string; tools: string[] }>;
      userId?: string;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<GatewayMcpServerRecord> {
    const db = tx ?? this.prisma;
    const row = await db.gatewayMcpServer.update({
      where: { id: params.id, organizationId: params.organizationId },
      data: {
        ...(params.instructions !== undefined
          ? { instructions: params.instructions }
          : {}),
        ...(params.sources !== undefined
          ? {
              virtualSources:
                params.sources as unknown as Prisma.InputJsonValue,
            }
          : {}),
      },
      select: selectWithUserCredentialHint(params.userId),
    });
    const sourceSummaryById = await this.loadSourceSummariesForRows({
      organizationId: params.organizationId,
      rows: [row],
      userId: params.userId,
      db,
    });
    return toSafeRecord(row, sourceSummaryById);
  }

  async delete(params: { organizationId: string; id: string }): Promise<{
    removedUserCredentials: string[];
    affectedVirtualServerNames: string[];
  }> {
    return this.prisma.$transaction(async (tx) => {
      const removedUserCredentials = await listUserEncryptedCredentials(
        tx,
        params.organizationId,
        params.id,
      );

      // Delete the target row first so its row lock is acquired in the same
      // REMOTE -> VIRTUAL order as createVirtual/updateVirtual (`FOR SHARE`).
      await tx.gatewayMcpServer.delete({
        where: { id: params.id, organizationId: params.organizationId },
      });

      const affected = await tx.$queryRaw<Array<{ name: string }>>(Prisma.sql`
        UPDATE "gateway_mcp_servers"
        SET
          "virtual_sources" = COALESCE(
            (
              SELECT jsonb_agg(elem)
              FROM jsonb_array_elements("virtual_sources") AS elem
              WHERE elem->>'serverId' <> ${params.id}
            ),
            '[]'::jsonb
          ),
          "updated_at" = NOW()
        WHERE "organization_id" = ${params.organizationId}
          AND "type" = 'VIRTUAL'::"GatewayMcpServerType"
          AND "virtual_sources" IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM jsonb_array_elements("virtual_sources") AS elem
            WHERE elem->>'serverId' = ${params.id}
          )
        RETURNING "name"
      `);

      return {
        removedUserCredentials,
        affectedVirtualServerNames: affected.map(({ name }) => name),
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

  private async loadSourceSummariesForRows(params: {
    organizationId: string;
    rows: ReadonlyArray<
      Pick<GatewayMcpServerRawRecord, "type" | "virtualSources">
    >;
    userId?: string;
    db?: PrismaClient | Prisma.TransactionClient;
  }): Promise<Map<string, SourceServerSummaryRow>> {
    const referencedIds = new Set<string>();
    for (const row of params.rows) {
      if (row.type !== "VIRTUAL") continue;
      for (const source of parseStoredVirtualSources(row.virtualSources)) {
        referencedIds.add(source.serverId);
      }
    }
    if (referencedIds.size === 0) return new Map();

    const db = params.db ?? this.prisma;
    const sourceRows = await db.gatewayMcpServer.findMany({
      where: {
        organizationId: params.organizationId,
        id: { in: [...referencedIds] },
        type: "REMOTE",
      },
      select: {
        id: true,
        name: true,
        authType: true,
        encryptedCredential: true,
        ...(params.userId
          ? {
              userCredentials: {
                where: { userId: params.userId },
                take: 1,
                select: { displaySecretKey: true, expiresAt: true },
              },
            }
          : {}),
      },
    });
    return new Map(sourceRows.map((row) => [row.id, row]));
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

function selectWithUserEncryptedCredential(userId?: string) {
  return {
    ...mcpServerSelectWithCredentials,
    ...(userId
      ? {
          userCredentials: {
            where: { userId },
            take: 1,
            select: { encryptedCredential: true },
          },
        }
      : {}),
  } satisfies Prisma.GatewayMcpServerSelect;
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

function extractSingleEncryptedCredential(row: unknown): string | null {
  if (
    row &&
    typeof row === "object" &&
    "userCredentials" in row &&
    Array.isArray(row.userCredentials)
  ) {
    const first = row.userCredentials[0] as
      | { encryptedCredential?: string }
      | undefined;
    return first?.encryptedCredential ?? null;
  }
  return null;
}

function parseStoredOAuthConfig(
  raw: unknown,
): GatewayMcpStoredOAuthConfig | null {
  if (raw === null || raw === undefined) return null;
  const parsed = GatewayMcpStoredOAuthConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function hasConfiguredSharedCredential(row: {
  authType: GatewayMcpAuthType;
  encryptedCredential: string | null;
}): boolean {
  return (
    (row.authType === "API_KEY_SHARED" ||
      row.authType === "OAUTH_CLIENT_CREDENTIALS") &&
    row.encryptedCredential !== null
  );
}

function hydrateVirtualSources(
  raw: unknown,
  sourceSummaryById?: ReadonlyMap<string, SourceServerSummaryRow>,
): GatewayMcpVirtualServerSourceRow[] {
  if (!sourceSummaryById || sourceSummaryById.size === 0) return [];
  return parseStoredVirtualSources(raw).flatMap((source) => {
    const summary = sourceSummaryById.get(source.serverId);
    if (!summary) return [];
    const userCredential =
      summary.authType === "API_KEY_USER" || summary.authType === "OAUTH_USER"
        ? summary.userCredentials?.[0]
        : undefined;
    return [
      {
        serverId: summary.id,
        serverName: summary.name,
        authType: summary.authType,
        hasSharedCredential: hasConfiguredSharedCredential(summary),
        hasUserCredential: userCredential !== undefined,
        userCredentialDisplayKey: userCredential?.displaySecretKey ?? null,
        userCredentialExpiresAt: userCredential?.expiresAt ?? null,
        tools: source.tools,
      },
    ];
  });
}

function toSafeRecord(
  row: GatewayMcpServerRawRecord & {
    userCredentials?: Array<{
      displaySecretKey: string | null;
      expiresAt: Date | null;
    }>;
  },
  sourceSummaryById?: ReadonlyMap<string, SourceServerSummaryRow>,
): GatewayMcpServerRecord {
  const userCredential =
    row.authType === "API_KEY_USER" || row.authType === "OAUTH_USER"
      ? row.userCredentials?.[0]
      : undefined;

  return {
    id: row.id,
    organizationId: row.organizationId,
    type: row.type,
    name: row.name,
    url: row.url,
    authType: row.authType,
    authHeaderName: row.authHeaderName,
    authHeaderPrefix: row.authHeaderPrefix,
    oauthConfig: parseStoredOAuthConfig(row.oauthConfig),
    hasSharedCredential: hasConfiguredSharedCredential(row),
    hasUserCredential: userCredential !== undefined,
    userCredentialDisplayKey: userCredential?.displaySecretKey ?? null,
    userCredentialExpiresAt: userCredential?.expiresAt ?? null,
    disabledCapabilities: row.disabledCapabilities,
    instructions: row.instructions,
    virtualSources:
      row.type === "VIRTUAL"
        ? hydrateVirtualSources(row.virtualSources, sourceSummaryById)
        : [],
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
  type?: GatewayMcpServerType,
): Prisma.GatewayMcpServerWhereInput {
  return {
    organizationId,
    ...(type ? { type } : {}),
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
