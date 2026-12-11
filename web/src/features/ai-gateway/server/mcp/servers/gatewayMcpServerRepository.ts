import type {
  GatewayConnectionStatus,
  GatewayMcpAuthType,
  GatewayMcpCapability,
  Prisma,
  PrismaClient,
} from "@langfuse/shared/src/db";
import { escapeSqlLikePattern } from "@langfuse/shared/src/server";

const mcpServerSelect = {
  id: true,
  organizationId: true,
  name: true,
  url: true,
  status: true,
  authType: true,
  disabledCapabilities: true,
  createdBy: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.GatewayMcpServerSelect;

export type GatewayMcpServerRecord = Prisma.GatewayMcpServerGetPayload<{
  select: typeof mcpServerSelect;
}>;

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
        select: mcpServerSelect,
      }),
      this.prisma.gatewayMcpServer.count({ where }),
    ]);

    return { servers, totalCount };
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

  async findByName(params: {
    organizationId: string;
    name: string;
  }): Promise<GatewayMcpServerRecord | null> {
    return this.prisma.gatewayMcpServer.findUnique({
      where: {
        organizationId_name: {
          organizationId: params.organizationId,
          name: params.name,
        },
      },
      select: mcpServerSelect,
    });
  }

  async findById(params: {
    organizationId: string;
    id: string;
  }): Promise<GatewayMcpServerRecord | null> {
    return this.prisma.gatewayMcpServer.findFirst({
      where: {
        id: params.id,
        organizationId: params.organizationId,
      },
      select: mcpServerSelect,
    });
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
    status: GatewayConnectionStatus;
    authType: GatewayMcpAuthType;
    disabledCapabilities: GatewayMcpCapability[];
    createdBy: string | null;
  }): Promise<GatewayMcpServerRecord> {
    return this.prisma.gatewayMcpServer.create({
      data: {
        organizationId: params.organizationId,
        name: params.name,
        url: params.url,
        status: params.status,
        authType: params.authType,
        disabledCapabilities: params.disabledCapabilities,
        createdBy: params.createdBy,
      },
      select: mcpServerSelect,
    });
  }

  async update(params: {
    organizationId: string;
    id: string;
    name?: string;
    url?: string;
    status?: GatewayConnectionStatus;
    disabledCapabilities?: GatewayMcpCapability[];
  }): Promise<GatewayMcpServerRecord> {
    return this.prisma.gatewayMcpServer.update({
      where: {
        id: params.id,
        organizationId: params.organizationId,
      },
      data: {
        ...(params.name !== undefined ? { name: params.name } : {}),
        ...(params.url !== undefined ? { url: params.url } : {}),
        ...(params.status !== undefined ? { status: params.status } : {}),
        ...(params.disabledCapabilities !== undefined
          ? { disabledCapabilities: params.disabledCapabilities }
          : {}),
      },
      select: mcpServerSelect,
    });
  }

  async delete(params: {
    organizationId: string;
    id: string;
  }): Promise<GatewayMcpServerRecord> {
    return this.prisma.gatewayMcpServer.delete({
      where: {
        id: params.id,
        organizationId: params.organizationId,
      },
      select: mcpServerSelect,
    });
  }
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
