import { LangfuseNotFoundError } from "@langfuse/shared";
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
  authType: GatewayMcpAuthType;
  oauthConfig: GatewayMcpStoredOAuthConfig | null;
  encryptedCredential: string | null;
  userEncryptedCredentials: string[];
};

const defaultOAuthConfigForPatch = (
  registrationMode: "automatic" | "static",
): GatewayMcpStoredOAuthConfig => ({
  registrationMode,
  clientId: null,
  hasClientSecret: false,
  scopes: null,
  tokenEndpointAuthMethod: null,
  resolvedRegistrationType: null,
  issuer: null,
  authorizationEndpoint: null,
  tokenEndpoint: null,
  revocationEndpoint: null,
  resource: null,
  authorizationResponseIssParameterSupported: false,
  connectedAt: null,
  tokenExpiresAt: null,
  grantedScopes: null,
});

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
        oauthConfig:
          params.oauthConfig === undefined
            ? Prisma.DbNull
            : (params.oauthConfig ?? Prisma.DbNull),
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
    oauthConfig?: GatewayMcpStoredOAuthConfig | null;
    oauthConfigPatch?: Partial<GatewayMcpStoredOAuthConfig>;
    encryptedCredential?: string | null;
    transformEncryptedCredential?: (
      currentEncryptedCredential: string | null,
    ) => string | null;
    disabledCapabilities?: GatewayMcpCapability[];
    clearUserCredentials?: boolean;
    captureRemovedOAuth?: boolean;
    userId?: string;
  }): Promise<{
    server: GatewayMcpServerRecord;
    removedOAuth: RemovedOAuthCredentialsSnapshot | null;
  }> {
    const baseUpdateData: Prisma.GatewayMcpServerUpdateInput = {
      ...(params.name !== undefined ? { name: params.name } : {}),
      ...(params.url !== undefined ? { url: params.url } : {}),
      ...(params.authType !== undefined ? { authType: params.authType } : {}),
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
    };

    const needsTransaction = Boolean(
      params.clearUserCredentials ||
      params.oauthConfigPatch ||
      params.transformEncryptedCredential ||
      params.captureRemovedOAuth,
    );

    if (!needsTransaction) {
      const row = await this.prisma.gatewayMcpServer.update({
        where: {
          id: params.id,
          organizationId: params.organizationId,
        },
        data: baseUpdateData,
        select: selectWithUserCredentialHint(params.userId),
      });
      return { server: toSafeRecord(row), removedOAuth: null };
    }

    return this.prisma.$transaction(async (tx) => {
      // Lock the parent server row first in the same order as
      // upsertUserOAuthCredentialIfServerMatches (FOR SHARE), preventing TOCTOU
      // races, deadlocks, and stale-snapshot overwrites against concurrent OAuth
      // token refreshes or registrations.
      const current = await lockServerRow(
        tx,
        params.organizationId,
        params.id,
        "UPDATE",
      );
      if (!current) {
        throw new LangfuseNotFoundError("MCP server not found");
      }

      const updateData: Prisma.GatewayMcpServerUpdateInput = {
        ...baseUpdateData,
      };
      if (params.oauthConfigPatch !== undefined) {
        updateData.oauthConfig = {
          ...(current.oauthConfig ??
            defaultOAuthConfigForPatch(
              params.oauthConfigPatch.registrationMode ?? "automatic",
            )),
          ...params.oauthConfigPatch,
        };
      }
      if (params.transformEncryptedCredential !== undefined) {
        updateData.encryptedCredential = params.transformEncryptedCredential(
          current.encryptedCredential,
        );
      }
      const row = await tx.gatewayMcpServer.update({
        where: { id: params.id, organizationId: params.organizationId },
        data: updateData,
        select: params.clearUserCredentials
          ? mcpServerSelectWithCredentials
          : selectWithUserCredentialHint(params.userId),
      });

      const deletedUserCredentials = params.clearUserCredentials
        ? await deleteAndCaptureUserCredentials(
            tx,
            params.organizationId,
            params.id,
            current.authType === "OAUTH_USER",
          )
        : [];

      const removedOAuth: RemovedOAuthCredentialsSnapshot | null =
        params.captureRemovedOAuth || params.clearUserCredentials
          ? {
              authType: current.authType,
              oauthConfig: current.oauthConfig,
              encryptedCredential: current.encryptedCredential,
              userEncryptedCredentials: deletedUserCredentials,
            }
          : null;

      return { server: toSafeRecord(row), removedOAuth };
    });
  }

  async delete(params: { organizationId: string; id: string }): Promise<{
    server: GatewayMcpServerRecord;
    removedOAuth: RemovedOAuthCredentialsSnapshot | null;
  }> {
    return this.prisma.$transaction(async (tx) => {
      const current = await lockServerRow(
        tx,
        params.organizationId,
        params.id,
        "UPDATE",
      );
      if (!current) {
        throw new LangfuseNotFoundError("MCP server not found");
      }

      const userEncryptedCredentials =
        current.authType === "OAUTH_USER"
          ? await readUserEncryptedCredentials(
              tx,
              params.organizationId,
              params.id,
            )
          : [];

      const row = await tx.gatewayMcpServer.delete({
        where: { id: params.id, organizationId: params.organizationId },
        select: mcpServerSelectWithCredentials,
      });

      const removedOAuth: RemovedOAuthCredentialsSnapshot | null =
        current.authType === "OAUTH_SHARED" || current.authType === "OAUTH_USER"
          ? {
              authType: current.authType,
              oauthConfig: current.oauthConfig,
              encryptedCredential: current.encryptedCredential,
              userEncryptedCredentials,
            }
          : null;

      return { server: toSafeRecord(row), removedOAuth };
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
    displaySecretKey: string;
  }): Promise<{ id: string; serverUpdatedAt: Date }> {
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
      },
      update: {
        encryptedCredential: params.encryptedCredential,
        displaySecretKey: params.displaySecretKey,
      },
      select: { id: true, server: { select: { updatedAt: true } } },
    });
    return { id: row.id, serverUpdatedAt: row.server.updatedAt };
  }

  async upsertUserOAuthCredentialIfServerMatches(params: {
    organizationId: string;
    serverId: string;
    userId: string;
    encryptedCredential: string;
    expiresAt: Date | null;
    expectedServer: {
      urlOrigin: string;
      clientId: string;
      issuer: string;
    };
  }): Promise<{ id: string } | null> {
    return this.prisma.$transaction(async (tx) => {
      const current = await lockServerRow(
        tx,
        params.organizationId,
        params.serverId,
        "SHARE",
      );
      if (
        !current ||
        current.authType !== "OAUTH_USER" ||
        current.urlOrigin !== params.expectedServer.urlOrigin ||
        current.oauthConfig?.clientId !== params.expectedServer.clientId ||
        current.oauthConfig?.issuer !== params.expectedServer.issuer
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
    });
  }

  async updateUserOAuthCredentialIfUnchanged(params: {
    organizationId: string;
    serverId: string;
    userId: string;
    previousEncryptedCredential: string;
    nextEncryptedCredential: string;
    expiresAt: Date | null;
    expectedServer: {
      urlOrigin: string;
      issuer: string;
    };
  }): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const current = await lockServerRow(
        tx,
        params.organizationId,
        params.serverId,
        "SHARE",
      );
      if (
        !current ||
        current.authType !== "OAUTH_USER" ||
        current.urlOrigin !== params.expectedServer.urlOrigin ||
        current.oauthConfig?.issuer !== params.expectedServer.issuer
      ) {
        return false;
      }

      const result = await tx.gatewayMcpUserCredential.updateMany({
        where: {
          organizationId: params.organizationId,
          serverId: params.serverId,
          userId: params.userId,
          encryptedCredential: params.previousEncryptedCredential,
        },
        data: {
          encryptedCredential: params.nextEncryptedCredential,
          expiresAt: params.expiresAt,
        },
      });
      return result.count > 0;
    });
  }

  async deleteUserOAuthCredentialIfUnchanged(params: {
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

  async updateSharedOAuthTokenIfServerMatches(params: {
    organizationId: string;
    serverId: string;
    expectedServer: {
      urlOrigin: string;
      clientId: string;
      issuer: string;
      previousEncryptedCredential?: string | null;
    };
    nextEncryptedCredential: string | null;
    oauthConfigPatch: Partial<GatewayMcpStoredOAuthConfig>;
  }): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const current = await lockServerRow(
        tx,
        params.organizationId,
        params.serverId,
        "UPDATE",
      );
      if (
        !current ||
        current.authType !== "OAUTH_SHARED" ||
        current.urlOrigin !== params.expectedServer.urlOrigin ||
        current.oauthConfig?.clientId !== params.expectedServer.clientId ||
        current.oauthConfig?.issuer !== params.expectedServer.issuer
      ) {
        return false;
      }
      if (
        params.expectedServer.previousEncryptedCredential !== undefined &&
        current.encryptedCredential !==
          params.expectedServer.previousEncryptedCredential
      ) {
        return false;
      }

      await tx.gatewayMcpServer.update({
        where: { id: params.serverId, organizationId: params.organizationId },
        data: {
          oauthConfig: { ...current.oauthConfig, ...params.oauthConfigPatch },
          encryptedCredential: params.nextEncryptedCredential,
        },
        select: { id: true },
      });
      return true;
    });
  }

  async updateServerOAuthRegistrationIfMatches(params: {
    organizationId: string;
    serverId: string;
    expectedAuthType: "OAUTH_SHARED" | "OAUTH_USER";
    expectedUrlOrigin: string;
    expectedRegistrationMode: "automatic" | "static";
    oauthConfigPatch: Partial<GatewayMcpStoredOAuthConfig>;
    nextEncryptedCredential?: string | null;
    clearUserCredentials?: boolean;
  }): Promise<
    | { updated: false }
    | { updated: true; removedOAuth: RemovedOAuthCredentialsSnapshot }
  > {
    return this.prisma.$transaction(async (tx) => {
      const current = await lockServerRow(
        tx,
        params.organizationId,
        params.serverId,
        "UPDATE",
      );
      if (
        !current ||
        current.authType !== params.expectedAuthType ||
        current.urlOrigin !== params.expectedUrlOrigin ||
        (current.oauthConfig?.registrationMode ?? "automatic") !==
          params.expectedRegistrationMode
      ) {
        return { updated: false };
      }

      await tx.gatewayMcpServer.update({
        where: { id: params.serverId, organizationId: params.organizationId },
        data: {
          oauthConfig: {
            ...(current.oauthConfig ??
              defaultOAuthConfigForPatch(params.expectedRegistrationMode)),
            ...params.oauthConfigPatch,
          },
          ...(params.nextEncryptedCredential !== undefined
            ? { encryptedCredential: params.nextEncryptedCredential }
            : {}),
        },
        select: { id: true },
      });

      const deletedUserCredentials = params.clearUserCredentials
        ? await deleteAndCaptureUserCredentials(
            tx,
            params.organizationId,
            params.serverId,
            true,
          )
        : [];

      return {
        updated: true,
        removedOAuth: {
          authType: current.authType,
          oauthConfig: current.oauthConfig,
          encryptedCredential: current.encryptedCredential,
          userEncryptedCredentials: deletedUserCredentials,
        },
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

async function lockServerRow(
  tx: Prisma.TransactionClient,
  organizationId: string,
  serverId: string,
  mode: "UPDATE" | "SHARE",
): Promise<{
  urlOrigin: string;
  authType: GatewayMcpAuthType;
  oauthConfig: GatewayMcpStoredOAuthConfig | null;
  encryptedCredential: string | null;
} | null> {
  const lockSql =
    mode === "UPDATE" ? Prisma.sql`FOR UPDATE` : Prisma.sql`FOR SHARE`;
  const [row] = await tx.$queryRaw<
    Array<{
      url: string;
      auth_type: GatewayMcpAuthType;
      oauth_config: unknown;
      encrypted_credential: string | null;
    }>
  >`
    SELECT "url", "auth_type", "oauth_config", "encrypted_credential"
    FROM "gateway_mcp_servers"
    WHERE "id" = ${serverId} AND "organization_id" = ${organizationId}
    ${lockSql}
  `;
  if (!row) return null;
  return {
    urlOrigin: new URL(row.url).origin,
    authType: row.auth_type,
    oauthConfig: parseStoredOAuthConfig(row.oauth_config),
    encryptedCredential: row.encrypted_credential,
  };
}

async function readUserEncryptedCredentials(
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

async function deleteAndCaptureUserCredentials(
  tx: Prisma.TransactionClient,
  organizationId: string,
  serverId: string,
  capture: boolean,
): Promise<string[]> {
  const captured = capture
    ? await readUserEncryptedCredentials(tx, organizationId, serverId)
    : [];
  await tx.gatewayMcpUserCredential.deleteMany({
    where: { organizationId, serverId },
  });
  return captured;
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
  let hasSharedCredential = false;
  if (row.authType === "API_KEY_SHARED") {
    hasSharedCredential = row.encryptedCredential !== null;
  } else if (row.authType === "OAUTH_SHARED") {
    hasSharedCredential =
      row.encryptedCredential !== null && Boolean(oauthConfig?.connectedAt);
  }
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
